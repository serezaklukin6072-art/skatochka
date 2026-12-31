const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const home = fs.readFileSync(path.join(root, "student-home.js"), "utf8");
const styles = fs.readFileSync(
  path.join(root, "student-experience.css"),
  "utf8",
);

assert.match(home, /class="homework-runner-list">\$\{tasks\.map/);
assert.match(home, /data-homework-task-index="\$\{index\}"/);
assert.match(home, /\$\{renderCourseTaskCard\(task, index\)\}/);
assert.match(home, /function activateHomeworkTaskIndex\(index/);
assert.match(home, /items\[nextIndex\]\.scrollIntoView/);
assert.match(
  home,
  /const longJump = Math\.abs\(nextIndex - previousIndex\) > 3/,
);
assert.match(home, /importedPlanImage \? 1280/);
assert.match(home, /importedPlanImage \? 668/);
assert.match(home, /loading="lazy"\$\{imageSizeAttributes\(image\.src\)\}/);
assert.match(home, /function observeHomeworkRunner\(\)/);
assert.doesNotMatch(home, /class="homework-runner-navigation"/);
assert.match(styles, /\.homework-runner-list \{ display: grid; gap: 28px; \}/);
assert.match(styles, /\.homework-runner-item \{[^}]*scroll-margin-top: 92px;/);
assert.match(styles, /\.homework-runner-nav \{[^}]*overflow-x: auto;/);
assert.match(
  styles,
  /#studentCourseTasks\.is-homework-runner \{[^}]*max-width: min\(920px, 100%\);[^}]*min-width: 0;/,
);

console.log(
  "PASS: домашняя работа отображается вертикальной лентой с быстрым переходом к каждому заданию.",
);
