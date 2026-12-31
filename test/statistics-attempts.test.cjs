const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const script = fs.readFileSync(
  path.join(root, "teacher-statistics.js"),
  "utf8",
);
const storage = new Map();
const context = {
  console,
  sessionStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, String(value)),
  },
  document: { addEventListener() {} },
  window: { TochkaAuth: {} },
};

vm.runInNewContext(script, context, { filename: "teacher-statistics.js" });

const attempt = (taskId, correct, timestamp) => ({
  userId: "student-1",
  taskId,
  courseSlug: "oge-linear",
  assignmentId: "work-1",
  ogeNumber: 1,
  topic: "Линейные уравнения",
  correct,
  timestamp,
});
const model = context.window.TochkaTeacherStatistics.buildModel(
  {
    students: [{ id: "student-1", name: "Ученик" }],
    groups: [],
    assignments: [],
    diagnostics: [],
    events: [],
    attempts: [
      attempt("first-try", true, "2026-10-06T08:00:00Z"),
      attempt("retry", false, "2026-10-06T09:00:00Z"),
      attempt("retry", true, "2026-10-06T09:05:00Z"),
      attempt("still-wrong", false, "2026-10-06T10:00:00Z"),
    ],
  },
  { exam: "oge", period: "all" },
  new Date("2026-10-06T12:00:00Z"),
);

assert.deepEqual(
  { ...model.answerSummary },
  { firstTry: 1, retry: 1, wrong: 1, wrongAttempts: 2 },
);
assert.deepEqual(
  { ...model.rows[0].answerSummary },
  { firstTry: 1, retry: 1, wrong: 1, wrongAttempts: 2 },
);
assert.match(script, /class="is-\$\{outcome\.key\}"/);
assert.match(script, /Не с первой попытки/);
assert.match(script, /Ошибки/);

console.log(
  "PASS: ошибки и повторные решения отображаются в общей и личной статистике.",
);
