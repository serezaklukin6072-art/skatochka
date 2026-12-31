const { once } = require("node:events");
const { mkdir, mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { devices, expect, test } = require("@playwright/test");
const { createServer } = require("../../server/server.cjs");

let app;
let root;
let origin;
let faults = [];
const screenshotDirectory = process.env.SKATOCHKA_TEST_SCREENSHOTS;

test.beforeEach(async ({ page }) => {
  app = undefined;
  faults = [];
  root = await mkdtemp(join(tmpdir(), "skatochka-browser-"));
  app = createServer({ directory: root, demo: true });
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  origin = "http://127.0.0.1:" + app.server.address().port;
  page.on("pageerror", (error) => faults.push(error.message));
  page.on("response", (response) => {
    const kind = response.request().resourceType();
    if (
      ["script", "stylesheet", "font", "image"].includes(kind) &&
      response.status() >= 400
    ) {
      faults.push(response.status() + " " + new URL(response.url()).pathname);
    }
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["http:", "https:"].includes(url.protocol) && url.origin !== origin) {
      faults.push("External resource requested from " + url.origin);
      await route.abort();
      return;
    }
    await route.continue();
  });
});

test.afterEach(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve));
  if (root) await rm(root, { recursive: true, force: true });
  expect(faults).toEqual([]);
});

async function login(page, role) {
  await page.goto(origin);
  await expect(page).toHaveURL(/\/login\.html(?:\?.*)?$/);
  const form = page.locator("#loginForm");
  await form.locator('[name="login"]').fill("demo-" + role);
  await form.locator('[name="password"]').fill("demo-local-only");
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/index\.html(?:\?.*)?$/);
  await expect(page.locator('[data-student-panel="home"]')).toBeVisible();
}

async function screenshot(page, name) {
  if (!screenshotDirectory) return;
  await expect(page.locator("html")).not.toHaveClass(/student-booting/);
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({
    path: join(screenshotDirectory, name + ".png"),
    animations: "disabled",
  });
}

async function openPanel(page, panel) {
  await page.goto(origin + "/index.html?tab=" + panel);
  await expect(
    page.locator('[data-student-panel="' + panel + '"]'),
  ).toBeVisible();
}

test("teacher can open their student roster and statistics", async ({
  page,
}) => {
  await login(page, "teacher");
  await expect(page.locator("#studentGreeting")).toContainText("Alex");
  await screenshot(page, "skatochka-teacher-home");
  await openPanel(page, "teacher");
  await expect(page.locator("#studentTeacherPanel")).toContainText(
    "Robin Demo",
  );
  await screenshot(page, "skatochka-students");
  await openPanel(page, "statistics");
  await expect(page.locator("#teacherStatistics")).not.toBeEmpty();
  await screenshot(page, "skatochka-statistics");
});

test("catalog and legacy course links resolve within the demo", async ({
  page,
}) => {
  await login(page, "student");
  await page.goto(origin + "/tasks.html");
  await page.locator("#globalCourse").selectOption("math-foundations");
  await expect(page.locator(".global-task-card")).toHaveCount(5);
  await page.locator(".global-task-card").first().click();
  await expect(page).toHaveURL(/course=math-foundations&task=math-foundations-6/);
  await expect(page.locator('[data-student-panel="course"]')).toBeVisible();
  await page.goto(origin + "/courses/math-foundations/index.html");
  await expect(page).toHaveURL(/index\.html\?course=math-foundations$/);
  await expect(page.locator('[data-student-panel="course"]')).toBeVisible();
  const restricted = await page.goto(origin + "/connection.html");
  expect(restricted.status()).toBe(403);
});

test("student can open homework and answer an interactive multiplication prompt", async ({
  page,
}) => {
  await login(page, "student");
  await expect(
    page.locator(".student-menu [data-teacher-link]").first(),
  ).toBeHidden();
  await screenshot(page, "skatochka-student-home");
  await openPanel(page, "homework");
  await expect(page.locator("#studentHomeworkList")).toContainText(
    "Math foundations practice",
  );
  await openPanel(page, "multiplication");
  await screenshot(page, "skatochka-multiplication-start");
  await page.locator("[data-multiply-start]").click();
  const form = page.locator("[data-multiply-answer]");
  await expect(form).toBeVisible();
  const exercise = page.locator("#multiplicationGame");
  const match = (await exercise.innerText()).match(/(\d+)\s*[×·]\s*(\d+)/);
  expect(match).toBeTruthy();
  await screenshot(page, "skatochka-multiplication");
  const answer = form.locator("input");
  await answer.fill(String(Number(match[1]) * Number(match[2])));
  await answer.press("Enter");
  await expect(exercise.locator("progress")).toHaveAttribute("value", "1");
  await screenshot(page, "skatochka-multiplication-next");
});

test("student can switch to English, complete homework, and submit it", async ({
  page,
}) => {
  await page.goto(origin);
  await page.locator("[data-language-picker] select").selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("heading", { name: "Sign in to your workspace" }),
  ).toBeVisible();
  await expect(page.locator(".site-header .account-menu")).toHaveCount(0);
  await screenshot(page, "skatochka-sign-in");
  await login(page, "student");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await openPanel(page, "homework");
  await page
    .locator("#studentHomeworkList [data-open-homework]")
    .first()
    .click();
  await expect(page.locator('[data-student-panel="course"]')).toBeVisible();
  const answers = { 6: 35, 12: 7, 15: 91, 16: 3240 };
  for (const [taskNumber, answer] of Object.entries(answers)) {
    const suffix = '"math-foundations-' + taskNumber + '"]';
    await page
      .locator("[data-course-task-answer=" + suffix)
      .fill(String(answer));
    await page.locator("[data-course-check-task=" + suffix).click();
    await expect(
      page.locator("[data-course-task-answer=" + suffix),
    ).toBeDisabled();
  }
  const submit = page.locator("[data-submit-course-homework]");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(submit).toHaveCount(0);
  await expect(page.locator("#homeworkRunnerStatus")).toContainText(
    "Работа отправлена на проверку",
  );
});

test.describe("mobile student", () => {
  const { defaultBrowserType, ...device } = devices["Pixel 7"];
  test.use(device);

  test("shows the dashboard and schedule within the viewport", async ({
    page,
  }) => {
    await login(page, "student");
    await expect(page.locator("#studentGreeting")).toContainText("Robin");
    await expect(page.locator("[data-language-picker] select")).toBeVisible();
    await screenshot(page, "skatochka-mobile-home");
    await openPanel(page, "schedule");
    const dimensions = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 2);
    await screenshot(page, "skatochka-mobile-schedule");
  });
});
