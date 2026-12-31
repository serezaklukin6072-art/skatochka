const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Store } = require("../server/store.cjs");

const root = path.join(__dirname, "..");
const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "tochka-multiplication-"),
);
const store = new Store(root, directory);

function finishRound(studentId, { mistake = false } = {}) {
  const game = store.rpc(studentId, "startMultiplicationGame");
  assert.equal(game.questions.length, 20);
  assert.equal(
    new Set(
      game.questions.map(({ a, b }) => [a, b].sort((x, y) => x - y).join("x")),
    ).size,
    20,
  );
  game.questions.forEach(({ a, b }) => {
    assert(a >= 2 && a <= 9);
    assert(b >= 2 && b <= 9);
  });

  store.db
    .prepare("UPDATE multiplication_games SET startedAt=? WHERE id=?")
    .run(Date.now() - 7000, game.id);
  if (mistake) {
    const first = game.questions[0];
    const wrong = store.rpc(studentId, "answerMultiplicationGame", [
      game.id,
      first.a * first.b + 1,
    ]);
    assert.equal(wrong.correct, false);
    assert.equal(wrong.mistakes, 1);
  }

  let result;
  for (const question of game.questions.slice(mistake ? 1 : 0))
    result = store.rpc(studentId, "answerMultiplicationGame", [
      game.id,
      question.a * question.b,
    ]);
  assert.equal(result.completed, true);
  return result;
}

try {
  store.setup({
    name: "Преподаватель",
    login: "teacher",
    password: "teacher-test",
  });
  const student = store.rpc("teacher-main", "createStudent", [
    {
      name: "Тестовый ученик",
      login: "speedtest",
      password: "speedtest123",
      className: "5",
    },
  ]);

  const first = finishRound(student.id, { mistake: true });
  assert.equal(first.mistakes, 1);
  assert(first.durationMs >= 9000);
  assert.equal(first.eligible, true);
  assert.equal(first.xpAwarded, 10);
  assert.equal(first.rank, 1);

  const now = Date.now();
  store.saveMultiplicationResults(
    store.multiplicationResults().concat([
      {
        id: "reward-2",
        userId: student.id,
        finishedAt: now - 200,
        rawDurationMs: 8000,
        durationMs: 8000,
        mistakes: 0,
        xp: 10,
        eligible: true,
      },
      {
        id: "reward-3",
        userId: student.id,
        finishedAt: now - 100,
        rawDurationMs: 8500,
        durationMs: 8500,
        mistakes: 0,
        xp: 10,
        eligible: true,
      },
    ]),
  );

  const fourth = finishRound(student.id);
  assert.equal(fourth.xpAwarded, 0);
  assert.equal(fourth.state.todayXp, 30);
  assert.equal(fourth.state.rewardedRunsToday, 3);
  assert.equal(fourth.state.leaderboard[0].userId, student.id);

  const row = store
    .engine(student.id)
    .season.model()
    .rows.find((item) => item.student.id === student.id);
  assert.equal(row.multiplicationPoints, 30);
  assert.equal(row.xp, 30);
  assert.equal(
    row.events.filter((item) => item.kind === "multiplication").length,
    3,
  );

  const savedBeforeTeacher = store.multiplicationResults().length;
  const teacherGame = store.rpc("teacher-main", "startMultiplicationGame");
  store.db
    .prepare("UPDATE multiplication_games SET startedAt=? WHERE id=?")
    .run(Date.now() - 7000, teacherGame.id);
  let teacherResult;
  for (const question of teacherGame.questions)
    teacherResult = store.rpc("teacher-main", "answerMultiplicationGame", [
      teacherGame.id,
      question.a * question.b,
    ]);
  assert.equal(teacherResult.completed, true);
  assert.equal(teacherResult.eligible, true);
  assert.equal(teacherResult.xpAwarded, 0);
  assert.equal(store.multiplicationResults().length, savedBeforeTeacher + 1);
  assert.equal(
    teacherResult.state.personalBest.durationMs,
    teacherResult.durationMs,
  );
  assert(
    teacherResult.state.leaderboard.some(
      (item) => item.userId === "teacher-main" && item.name === "Преподаватель",
    ),
  );

  const extraStudents = Array.from({ length: 24 }, (_, index) =>
    store.rpc("teacher-main", "createStudent", [
      {
        name: `Участник ${index + 2}`,
        login: `speedtest-${index + 2}`,
        password: "speedtest123",
        className: "5",
      },
    ]),
  );
  store.saveMultiplicationResults(
    store.multiplicationResults().concat(
      extraStudents.map((item, index) => ({
        id: `full-top-${index}`,
        userId: item.id,
        finishedAt: now + index + 1,
        rawDurationMs: 12000 + index,
        durationMs: 12000 + index,
        mistakes: 0,
        xp: 0,
        eligible: true,
      })),
    ),
  );
  const fullLeaderboard = store.multiplicationState(student.id).leaderboard;
  assert.equal(fullLeaderboard.length, 26);
  assert.equal(fullLeaderboard.at(-1).rank, 26);
  assert(
    !fs
      .readFileSync(path.join(root, "multiplication.js"), "utf8")
      .includes("rows.slice(0, 10)"),
  );
  console.log(
    "PASS: бесконечная таблица, рейтинг, штраф, EXP, дневной лимит и режим преподавателя работают.",
  );
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
