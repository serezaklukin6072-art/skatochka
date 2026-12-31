const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const home = fs.readFileSync(path.join(root, "student-home.js"), "utf8");
const styles = fs.readFileSync(
  path.join(root, "teacher-workspace.css"),
  "utf8",
);

assert.match(home, /function renderTeacherHomeworkQueue\(queue\)/);
assert.match(
  home,
  /function teacherHomeworkSubmissions\(assignments = homeworkAssignmentsForUser\(\), waitingOnly = false\)/,
);
assert.match(
  home,
  /submission\.ready && \(!waitingOnly \|\| !submission\.review\)/,
);
assert.match(
  home,
  /function renderTeacherHomeworkSubmissions\(items, mode = "submitted"\)/,
);
assert.match(home, /item\.student\?\.name/);
assert.match(home, /item\.assignment\.title/);
assert.match(home, /homeworkSubmittedLabel\(submittedAt\)/);
assert.match(home, /data-review-student=/);
assert.match(home, /if \(filter === "submitted"\) return submissions\.length/);
assert.match(
  home,
  /if \(filter === "waiting"\) return submissions\.filter\(item => !item\.review\)\.length/,
);
assert.match(
  home,
  /if \(filter === "checked"\) return submissions\.filter\(item => item\.review\)\.length/,
);
assert.match(
  home,
  /\["all", "Все"\], \["submitted", "Сданные"\], \["waiting", "На проверке"\]/,
);
assert.match(home, /checked \? "Посмотреть" : "Проверить"/);
assert.match(styles, /\.teacher-homework-submission-queue article/);
assert.match(
  styles,
  /\.teacher-homework-submission-queue article\.is-reviewed/,
);
assert.match(
  styles,
  /@media \(max-width: 760px\)[\s\S]*\.teacher-homework-submission-queue article/,
);

console.log(
  "PASS: все сдачи видны отдельно, а очередь проверки и проверенные работы не смешиваются.",
);
