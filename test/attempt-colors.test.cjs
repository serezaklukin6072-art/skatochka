const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Store } = require("../server/store.cjs");

const root = path.join(__dirname, "..");
const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "tochka-attempt-colors-"),
);
const store = new Store(root, directory);

try {
  store.setup({
    name: "Преподаватель",
    login: "teacher",
    password: "teacher-test",
  });
  const auth = store.engine("teacher-main").auth;
  const attempt = (correct, timestamp) => ({
    taskId: "task-1",
    courseSlug: "ege-profile",
    assignmentId: "work-1",
    correct,
    timestamp,
  });

  assert.equal(
    auth.attemptOutcome(
      [attempt(false, "2026-10-06T10:00:00Z")],
      "task-1",
      "ege-profile",
      "work-1",
    ).key,
    "wrong",
  );
  assert.equal(
    auth.attemptOutcome(
      [
        attempt(false, "2026-10-06T10:00:00Z"),
        attempt(true, "2026-10-06T10:05:00Z"),
      ],
      "task-1",
      "ege-profile",
      "work-1",
    ).key,
    "retry",
  );
  assert.equal(
    auth.attemptOutcome(
      [attempt(true, "2026-10-06T10:00:00Z")],
      "task-1",
      "ege-profile",
      "work-1",
    ).key,
    "correct",
  );
  assert.equal(
    auth.attemptOutcome(
      [attempt(null, "2026-10-06T10:00:00Z")],
      "task-1",
      "ege-profile",
      "work-1",
    ).key,
    "manual",
  );
  assert.equal(
    auth.attemptOutcome([], "task-1", "ege-profile", "work-1").key,
    "new",
  );
  console.log(
    "PASS: ошибки красные, а верные ответы после повторной попытки жёлтые.",
  );
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
