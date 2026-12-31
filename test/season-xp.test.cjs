const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Store } = require("../server/store.cjs");

const root = path.join(__dirname, "..");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tochka-season-xp-"));
const store = new Store(root, directory);

try {
  store.setup({
    name: "Преподаватель",
    login: "teacher",
    password: "teacher-test",
  });
  const student = store.rpc("teacher-main", "createStudent", [
    {
      name: "Ученик",
      login: "season-xp",
      password: "season-xp-123",
      className: "9",
    },
  ]);
  const engine = store.engine("teacher-main");
  const commonSeason = {
    version: 1,
    month: "2026-10",
    week: "2026-10-05",
    dueAt: Date.parse("2026-10-12T23:59:59+05:00"),
    studentIds: [student.id],
  };
  const reward = (correct, total, earnedAt) => ({
    version: 1,
    correct,
    total,
    earnedAt,
  });
  const assignment = (id, mode, correct, total) => ({
    id,
    title: id === "mock" ? "Пробник" : "Домашняя работа",
    status: "active",
    season: { ...commonSeason, mode },
    submissions: {
      [student.id]: {
        studentId: student.id,
        submittedAt: "2026-10-06T10:00:00.000Z",
        season: reward(correct, total, "2026-10-06T10:00:00.000Z"),
      },
    },
  });
  const model = engine.season.buildModel(
    {
      assignments: [
        assignment("graded", "graded", 4, 5),
        assignment("mock", "mock", 15, 20),
        { id: "off", title: "Без EXP", submissions: {} },
      ],
      students: [student],
      groups: [],
      multiplication: [],
    },
    "2026-10",
    new Date("2026-10-20T12:00:00+05:00"),
  );
  const row = model.rows[0];
  assert.equal(row.gradedPoints, 80);
  assert.equal(row.mockPoints, 75);
  assert.equal(row.xp, 155);
  assert.equal(
    JSON.stringify(row.events.map((event) => event.kind).sort()),
    JSON.stringify(["graded", "mock"]),
  );

  const completeModel = engine.season.buildModel(
    {
      assignments: [
        assignment("main", "main", 5, 5),
        assignment("challenge", "challenge", 1, 2),
        assignment("graded", "graded", 4, 5),
        assignment("mock", "mock", 15, 20),
      ],
      students: [student],
      groups: [],
      multiplication: [
        {
          id: "multiply-xp",
          userId: student.id,
          finishedAt: Date.parse("2026-10-06T12:00:00.000Z"),
          xp: 10,
          durationMs: 9000,
        },
      ],
    },
    "2026-10",
    new Date("2026-10-20T12:00:00+05:00"),
  );
  const completeRow = completeModel.rows[0];
  assert.equal(completeRow.mainPoints, 100);
  assert.equal(completeRow.timelyPoints, 20);
  assert.equal(completeRow.challengePoints, 25);
  assert.equal(completeRow.gradedPoints, 80);
  assert.equal(completeRow.mockPoints, 75);
  assert.equal(completeRow.regularityPoints, 30);
  assert.equal(completeRow.multiplicationPoints, 10);
  assert.equal(completeRow.xp, 340);

  const mockSeason = engine.season.prepare(
    {
      kind: "pdf",
      workType: "mock",
      dueDate: "2026-10-20",
      groupIds: [],
      studentIds: [student.id],
      taskIds: [],
    },
    "mock",
    [],
    new Date("2026-10-06T12:00:00+05:00"),
  );
  assert.equal(mockSeason.mode, "mock");
  const gradedSeason = engine.season.prepare(
    {
      kind: "pdf",
      workType: "homework",
      dueDate: "2026-10-20",
      groupIds: [],
      studentIds: [student.id],
      taskIds: [],
    },
    "graded",
    [],
    new Date("2026-10-06T12:00:00+05:00"),
  );
  assert.equal(gradedSeason.mode, "graded");
  assert.throws(
    () =>
      engine.season.prepare(
        {
          kind: "pdf",
          workType: "homework",
          dueDate: "2026-10-20",
          groupIds: [],
          studentIds: [student.id],
          taskIds: [],
        },
        "main",
        [],
        new Date("2026-10-06T12:00:00+05:00"),
      ),
    /после проверки/,
  );

  const reviewAssignment = {
    id: "homework-reviewed",
    title: "PDF после проверки",
    workType: "homework",
    kind: "pdf",
    courseSlug: "",
    groupIds: [],
    studentIds: [student.id],
    taskIds: [],
    dueDate: "2026-10-20",
    status: "active",
    submissions: {
      [student.id]: {
        studentId: student.id,
        submittedAt: "2026-10-06T10:00:00.000Z",
      },
    },
    reviews: {},
    season: gradedSeason,
    createdAt: "2026-10-06T09:00:00.000Z",
    updatedAt: "2026-10-06T10:00:00.000Z",
  };
  store.db
    .prepare(
      "INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .run("tochka-homework-assignments-v1", JSON.stringify([reviewAssignment]));
  store.rpc("teacher-main", "reviewHomeworkAssignment", [
    reviewAssignment.id,
    student.id,
    { points: 7, maxPoints: 10, comment: "Хорошо" },
  ]);
  const saved = JSON.parse(
    store.snapshot("teacher-main").storage["tochka-homework-assignments-v1"],
  )[0];
  assert.equal(saved.submissions[student.id].season.correct, 7);
  assert.equal(saved.submissions[student.id].season.total, 10);

  const secondStudent = store.rpc("teacher-main", "createStudent", [
    {
      name: "Второй ученик",
      login: "season-xp-two",
      password: "season-xp-456",
      className: "9",
    },
  ]);
  const sharedAssignment = {
    id: "shared-season-work",
    title: "Общая работа сезона",
    workType: "homework",
    kind: "pdf",
    courseSlug: "",
    groupIds: [],
    studentIds: [student.id, secondStudent.id],
    taskIds: [],
    dueDate: "2026-10-20",
    status: "active",
    submissions: {
      [student.id]: {
        studentId: student.id,
        submittedAt: "2026-10-06T10:00:00.000Z",
        season: reward(9, 10, "2026-10-06T10:00:00.000Z"),
      },
      [secondStudent.id]: {
        studentId: secondStudent.id,
        submittedAt: "2026-10-06T11:00:00.000Z",
        season: reward(4, 10, "2026-10-06T11:00:00.000Z"),
      },
    },
    reviews: {},
    season: {
      ...commonSeason,
      studentIds: [student.id, secondStudent.id],
      mode: "graded",
    },
    createdAt: "2026-10-05T09:00:00.000Z",
    updatedAt: "2026-10-06T11:00:00.000Z",
  };
  store.db
    .prepare(
      "INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .run("tochka-homework-assignments-v1", JSON.stringify([sharedAssignment]));

  const firstSeason = store.snapshot(student.id).seasons["2026-10"];
  const secondSeason = store.snapshot(secondStudent.id).seasons["2026-10"];
  const firstOwn = firstSeason.rows.find(
    (item) => item.student.id === student.id,
  );
  const firstOther = firstSeason.rows.find(
    (item) => item.student.id === secondStudent.id,
  );
  const secondOwn = secondSeason.rows.find(
    (item) => item.student.id === secondStudent.id,
  );
  const secondOther = secondSeason.rows.find(
    (item) => item.student.id === student.id,
  );

  assert.equal(firstOwn.xp, 90);
  assert.equal(firstOwn.gradedPoints, 90);
  assert.equal(firstOwn.events.length, 1);
  assert.equal(secondOwn.xp, 40);
  assert.equal(secondOwn.gradedPoints, 40);
  assert.equal(secondOwn.events.length, 1);
  assert.equal(firstOther.xp, 40);
  assert.equal(secondOther.xp, 90);
  assert.equal(firstOther.events.length, 0);
  assert.equal(secondOther.events.length, 0);
  assert.equal(Object.hasOwn(firstOther, "gradedPoints"), false);
  assert.equal(Object.hasOwn(secondOther, "gradedPoints"), false);
  assert.deepEqual(
    firstSeason.rows.map((item) => [item.student.id, item.xp, item.rank]),
    secondSeason.rows.map((item) => [item.student.id, item.xp, item.rank]),
  );
  assert.deepEqual(
    firstSeason.leaders.map((item) => item.student.id),
    secondSeason.leaders.map((item) => item.student.id),
  );

  const seasonUi = fs.readFileSync(path.join(root, "season-ui.js"), "utf8");
  const seasonCss = fs.readFileSync(path.join(root, "season.css"), "utf8");
  assert.match(seasonUi, /class="season-global-ranking"/);
  assert.match(seasonUi, /model\.rows\.map\(item =>/);
  assert.doesNotMatch(seasonUi, /data-season-group/);
  assert.match(seasonCss, /\.season-dashboard-layout/);
  assert.match(
    seasonCss,
    /grid-template-columns: minmax\(0, 1fr\) minmax\(280px, 330px\)/,
  );
  console.log(
    "PASS: все источники EXP, личная статистика и единый общий топ батл-пасса работают раздельно.",
  );
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
