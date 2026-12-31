const assert = require("node:assert/strict");
const progress = require("../progress.js");

const source = (student, assignments = [], groups = []) => ({
  students: [student],
  groups,
  assignments,
  attempts: [],
  diagnostics: [],
  tasks: [],
});
const student = (id, className, courseSlugs = []) => ({
  id,
  className,
  courseSlugs,
});
const assignment = (studentId, courseSlug) => ({
  id: `work-${courseSlug}`,
  status: "active",
  workType: "homework",
  courseSlug,
  studentIds: [studentId],
  groupIds: [],
  submissions: {},
  reviews: {},
  updatedAt: "2026-10-06T12:00:00.000Z",
});

const eleventh = student("student-11", "11 класс");
assert.equal(
  progress.buildModel(source(eleventh), eleventh.id).preferences.exam,
  "ege-profile",
);
assert.equal(
  progress.buildModel(
    source(eleventh, [assignment(eleventh.id, "ege-profile-trial-1")]),
    eleventh.id,
  ).preferences.exam,
  "ege-profile",
);

const baseStudent = student("student-base", "11 класс", [
  "ege-base",
  "ege-base-trials-2027",
]);
assert.equal(
  progress.buildModel(source(baseStudent), baseStudent.id).preferences.exam,
  "ege-base",
);

const ninth = student("student-9", "9 класс");
assert.equal(
  progress.buildModel(source(ninth), ninth.id).preferences.exam,
  "oge",
);

assert.equal(
  progress.buildModel(
    source(eleventh, [assignment(eleventh.id, "ege-profile-trial-1")]),
    eleventh.id,
    { exam: "oge" },
  ).preferences.exam,
  "oge",
);

console.log(
  "PASS: программа прогресса учитывает класс, доступные курсы, назначения и ручной выбор.",
);
