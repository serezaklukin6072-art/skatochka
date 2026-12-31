const assert = require("node:assert/strict");
delete process.env.SKATOCHKA_TIME_ZONE;
const schedule = require("../schedule.js");

const lesson = {
  id: "timezone-lesson",
  date: "2026-10-07",
  time: "19:00",
  duration: "60 мин",
  timezone: "Asia/Yekaterinburg",
  repeatType: "once",
};

assert.equal(
  schedule.instantFor(lesson.date, lesson.time, lesson.timezone).toISOString(),
  "2026-10-07T14:00:00.000Z",
);

const moscow = schedule.viewerOccurrence(
  schedule.occurrence(lesson, lesson.date),
  "Europe/Moscow",
);
assert.equal(moscow.displayDate, "2026-10-07");
assert.equal(moscow.displayTime, "17:00");

const vladivostok = schedule.viewerOccurrence(
  schedule.occurrence(lesson, lesson.date),
  "Asia/Vladivostok",
);
assert.equal(vladivostok.displayDate, "2026-10-08");
assert.equal(vladivostok.displayTime, "00:00");
const nextDayRows = schedule.occurrencesForViewerDate(
  lesson,
  "2026-10-08",
  "Asia/Vladivostok",
);
assert.equal(nextDayRows.length, 1);
assert.equal(nextDayRows[0].sourceDate, "2026-10-07");
assert.equal(
  schedule.occurrencesForViewerDate(lesson, "2026-10-07", "Asia/Vladivostok")
    .length,
  0,
);

const recurring = {
  id: "dst-series",
  date: "2026-03-22",
  time: "19:00",
  duration: "60 мин",
  timezone: "Europe/Berlin",
  recurrence: { frequency: "weekly", interval: 1, weekdays: [7] },
};
const beforeDst = schedule.viewerOccurrence(
  schedule.occurrence(recurring, "2026-03-22"),
  "Europe/Berlin",
);
const afterDst = schedule.viewerOccurrence(
  schedule.occurrence(recurring, "2026-03-29"),
  "Europe/Berlin",
);
assert.equal(beforeDst.displayTime, "19:00");
assert.equal(afterDst.displayTime, "19:00");
assert.equal(beforeDst.startAt, "2026-03-22T18:00:00.000Z");
assert.equal(afterDst.startAt, "2026-03-29T17:00:00.000Z");

assert.equal(schedule.timeZoneOf({}), "UTC");
assert.throws(
  () => schedule.validate([{ ...lesson, timezone: "Moon/Sea_of_Tranquility" }]),
  /часовой пояс/,
);
schedule.validate([lesson]);

process.env.SKATOCHKA_TIME_ZONE = "Europe/London";
delete require.cache[require.resolve("../schedule.js")];
assert.equal(require("../schedule.js").timeZoneOf({}), "Europe/London");

console.log(
  "PASS: календарь сохраняет единый момент и корректно показывает его в разных часовых поясах.",
);
