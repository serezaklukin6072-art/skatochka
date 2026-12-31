const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { createServer } = require("../server/server.cjs");

async function listen(directory, options = {}) {
  const app = createServer({ directory, ...options });
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  const origin = "http://127.0.0.1:" + app.server.address().port;
  const request = (path, { data, cookie, redirect = "manual" } = {}) =>
    fetch(origin + path, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        ...(cookie && { cookie }),
        ...(data !== undefined && {
          origin,
          "content-type": "application/json",
        }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      redirect,
    });
  const stop = () => new Promise((resolve) => app.server.close(resolve));
  return { ...app, request, stop };
}

async function login(request, credentials) {
  const response = await request("/api/login", { data: credentials });
  assert.equal(response.status, 200);
  const header = response.headers.get("set-cookie");
  assert.match(header, /;\s*HttpOnly/i);
  assert.match(header, /;\s*SameSite=Strict/i);
  return { user: (await response.json()).result, cookie: header.split(";")[0] };
}

async function successful(response) {
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  return result;
}

const demoPassword = "demo-local-only";

test("a clean instance initializes once and keeps user data across restarts", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "skatochka-http-"));
  let app = await listen(directory);
  t.after(async () => {
    await app.stop();
    await rm(directory, { recursive: true, force: true });
  });

  assert.equal((await successful(await app.request("/api/health"))).ok, true);
  const initial = await successful(await app.request("/api/state"));
  assert.equal(initial.setupRequired, true);
  assert.equal(initial.user, null);
  assert.equal((await app.request("/")).headers.get("location"), "/login.html");
  assert.equal((await app.request("/api/export")).status, 401);

  const credentials = {
    login: "test-owner",
    password: "fixture-only-password",
  };
  const owner = {
    ...credentials,
    name: "Fixture Owner",
    token: app.setupToken,
  };
  assert.ok(owner.token);
  const setup = await successful(
    await app.request("/api/setup", { data: owner }),
  );
  assert.equal(setup.result.role, "teacher");
  assert.equal(setup.snapshot.setupRequired, false);
  const duplicate = await app.request("/api/setup", { data: owner });
  assert.ok(duplicate.status >= 400 && duplicate.status < 500);

  await app.stop();
  app = await listen(directory);
  const afterRestart = await login(app.request, credentials);
  assert.equal(afterRestart.user.login, credentials.login);
  assert.equal(afterRestart.user.name, owner.name);
});

test("demo users have scoped access and an assigned answer can be recorded", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "skatochka-demo-"));
  const app = await listen(directory, { demo: true });
  t.after(async () => {
    await app.stop();
    await rm(directory, { recursive: true, force: true });
  });
  const owner = await login(app.request, {
    login: "demo-teacher",
    password: demoPassword,
  });
  const student = await login(app.request, {
    login: "demo-student",
    password: demoPassword,
  });
  assert.equal(owner.user.role, "teacher");
  assert.equal(student.user.role, "student");
  assert.equal(
    (await app.request("/editor.html", { cookie: student.cookie })).status,
    403,
  );
  const denied = await app.request("/api/rpc", {
    cookie: student.cookie,
    data: {
      method: "createGroup",
      args: [{ name: "Restricted fixture group" }],
    },
  });
  assert.ok(denied.status >= 400 && denied.status < 500);

  const [courseSlug, tasks] = Object.entries(
    app.store.engine(owner.user.id).tasks,
  ).find(([, list]) => list.some((task) => task.answer && !task.manual));
  const task = tasks.find((item) => item.answer && !item.manual);
  const rpc = async (user, method, args) =>
    successful(
      await app.request("/api/rpc", {
        cookie: user.cookie,
        data: { method, args },
      }),
    );
  const { result: work } = await rpc(owner, "createHomeworkAssignment", [
    {
      title: "Integration test practice",
      courseSlug,
      taskIds: [task.id],
      studentIds: [student.user.id],
    },
  ]);
  const attempt = { courseSlug, taskId: task.id, assignmentId: work.id };
  const { result: wrong } = await rpc(student, "recordAttempt", [
    {
      ...attempt,
      value: "",
      correct: true,
    },
  ]);
  assert.equal(wrong.correct, false);
  const { result: correct } = await rpc(student, "recordAttempt", [
    {
      ...attempt,
      value: task.answer,
    },
  ]);
  assert.equal(correct.correct, true);
  assert.equal(correct.attemptNumber, 2);
  await rpc(student, "submitHomeworkAssignment", [work.id, {}]);
  const { result: graded } = await rpc(owner, "reviewHomeworkAssignment", [
    work.id,
    student.user.id,
    { points: 1, maxPoints: 1 },
  ]);
  assert.equal(graded.review.points, 1);
  await successful(
    await app.request("/api/logout", { cookie: student.cookie, data: {} }),
  );
  assert.equal(
    (
      await successful(
        await app.request("/api/state", { cookie: student.cookie }),
      )
    ).user,
    null,
  );
});
