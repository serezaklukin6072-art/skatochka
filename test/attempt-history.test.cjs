const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const context = { window: {} };
vm.runInNewContext(
  fs.readFileSync(path.join(root, "attempt-history.js"), "utf8"),
  context,
);
const history = context.window.TochkaAttemptHistory;
const attempt = (id, number, value, correct, extra = {}) => ({
  id,
  userId: "student-1",
  courseSlug: "ege-profile-trigonometry",
  taskId: "trig-1",
  assignmentId: "work-1",
  ogeNumber: 13,
  topic: "Тригонометрия",
  attemptNumber: number,
  value,
  correct,
  correctAnswer: "π/6 + 2πn; 5π/6 + 2πn",
  timestamp: `2026-10-09T09:0${number}:00Z`,
  ...extra,
});
const rows = [
  attempt("third", 3, "π/6 + 2πn; 5π/6 + 2πn", true),
  attempt("second", 2, "  5pi/6 + 2pi*n\n& <x>  ", false),
  attempt("first", 1, "0", false),
  attempt("other-homework", 1, "other", false, { assignmentId: "work-2" }),
  attempt("practice", 1, "practice", false, { assignmentId: "" }),
  attempt("other-course", 1, "other-course", false, { courseSlug: "ege-base" }),
];
const scoped = history.forTask(
  rows,
  "trig-1",
  "ege-profile-trigonometry",
  "work-1",
);
assert.equal(
  scoped.length,
  3,
  "homework and practice histories must stay separate",
);
const html = history.render(scoped);
assert.equal((html.match(/<details class="teacher-attempt /g) || []).length, 3);
assert.equal(
  (html.match(/<summary>/g) || []).length,
  3,
  "each attempt needs its own clickable summary",
);
assert.match(html, /<pre>0<\/pre>/);
assert.match(
  html,
  /<pre>  5pi\/6 \+ 2pi\*n\n&amp; &lt;x&gt;  <\/pre>/,
  "original spacing and text must be preserved and escaped",
);
assert.ok(
  html.indexOf('data-attempt-id="first"') <
    html.indexOf('data-attempt-id="second"'),
);
assert.ok(
  html.indexOf('data-attempt-id="second"') <
    html.indexOf('data-attempt-id="third"'),
);
assert.match(html, /Попытка 3<\/b><span class="teacher-attempt-result">Верно/);
assert.doesNotMatch(
  html,
  /<details[^>]*\sopen(?:\s|>)/,
  "answers stay collapsed until their individual click",
);
const single = history.render(scoped, { onlyAttempt: scoped[0] });
assert.equal((single.match(/<details/g) || []).length, 1);
assert.match(single, /Попытка 3/);
assert.doesNotMatch(single, /data-attempt-id="first"/);
assert.equal(
  (
    history
      .renderGroups(rows)
      .match(/<details class="teacher-attempt-group /g) || []
  ).length,
  4,
);
const withPhoto = history.render([
  attempt("photo", 1, "√3/2", null, {
    status: "manual",
    attachmentDataUrl: "data:image/png;base64,aGVsbG8=",
    attachmentName: 'Фото "решения"',
  }),
]);
assert.match(withPhoto, /Открыть фото решения/);
assert.match(withPhoto, /Фото &quot;решения&quot;/);
assert.match(withPhoto, /Ручная проверка/);

const statisticsContext = {
  window: { TochkaAuth: {} },
  document: { addEventListener() {} },
  sessionStorage: {
    getItem() {
      return null;
    },
    setItem() {},
  },
};
vm.runInNewContext(
  fs.readFileSync(path.join(root, "teacher-statistics.js"), "utf8"),
  statisticsContext,
);
const periodRows = scoped.map((row) =>
  row.id === "first" ? { ...row, timestamp: "2026-09-01T09:00:00Z" } : row,
);
const model = statisticsContext.window.TochkaTeacherStatistics.buildModel(
  {
    students: [{ id: "student-1", name: "Ученик" }],
    groups: [],
    assignments: [],
    diagnostics: [],
    events: [],
    attempts: [
      ...periodRows,
      { ...periodRows[0], id: "another-student", userId: "student-2" },
    ],
  },
  { exam: "ege", period: "7" },
  new Date("2026-10-09T12:00:00Z"),
);
assert.equal(
  model.rows[0].practice.length,
  2,
  "metrics follow the selected period",
);
assert.equal(
  model.rows[0].attemptHistory.length,
  3,
  "individual answer history includes earlier attempts without another student's answers",
);

console.log(
  "PASS: all three original answers open individually in order, with isolated task/homework histories and safe text rendering.",
);
