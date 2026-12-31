const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Store } = require("../server/store.cjs");

const root = path.join(__dirname, "..");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tochka-payments-"));
const store = new Store(root, directory);
const key = "tochka-student-payments-v1";

try {
  store.setup({
    name: "Преподаватель",
    login: "teacher",
    password: "teacher-test",
  });
  const student = store.rpc("teacher-main", "createStudent", [
    {
      name: "Ученик",
      login: "payment-test",
      password: "payment-test-123",
      className: "7",
    },
  ]);
  const packagePayment = {
    id: "payment-test-package",
    studentId: student.id,
    type: "lessons",
    amountKopecks: 800000,
    paidAt: "2026-10-06",
    lessons: 8,
    usedLessons: 2,
    period: "",
    note: "Перевод",
    createdAt: "2026-10-06T10:00:00.000Z",
    updatedAt: "2026-10-06T10:00:00.000Z",
  };
  const firstValue = JSON.stringify([packagePayment]);
  store.setStorage("teacher-main", key, firstValue, null);

  assert.equal(
    JSON.parse(store.snapshot("teacher-main").storage[key])[0].usedLessons,
    2,
  );
  assert.equal(
    store.snapshot(student.id).storage[key],
    undefined,
    "ученик не должен получать финансовые данные",
  );
  assert.throws(
    () => store.setStorage(student.id, key, "[]", firstValue),
    /Недостаточно прав/,
  );

  const monthlyPayment = {
    id: "payment-test-monthly",
    studentId: student.id,
    type: "monthly",
    amountKopecks: 1200000,
    paidAt: "2026-10-06",
    lessons: 0,
    usedLessons: 0,
    period: "",
    validFrom: "2026-09-15",
    validUntil: "2026-10-14",
    note: "",
    createdAt: "2026-10-06T11:00:00.000Z",
    updatedAt: "2026-10-06T11:00:00.000Z",
  };
  const secondValue = JSON.stringify([packagePayment, monthlyPayment]);
  store.setStorage("teacher-main", key, secondValue, firstValue);
  assert.equal(
    JSON.parse(store.snapshot("teacher-main").storage[key]).length,
    2,
  );

  assert.throws(
    () =>
      store.setStorage(
        "teacher-main",
        key,
        JSON.stringify([{ ...packagePayment, usedLessons: 9 }]),
        secondValue,
      ),
    /Проверьте сумму/,
  );
  assert.throws(
    () =>
      store.setStorage(
        "teacher-main",
        key,
        JSON.stringify([{ ...packagePayment, paidAt: "2026-02-31" }]),
        secondValue,
      ),
    /Проверьте сумму/,
  );
  assert.throws(
    () =>
      store.setStorage(
        "teacher-main",
        key,
        JSON.stringify([
          {
            ...monthlyPayment,
            validFrom: "2026-10-15",
            validUntil: "2026-10-14",
          },
        ]),
        secondValue,
      ),
    /Проверьте сумму/,
  );
  assert.throws(
    () => store.setStorage("teacher-main", key, "[]", firstValue),
    /Данные изменились в другом окне/,
  );

  store.rpc("teacher-main", "deleteStudent", [student.id]);
  assert.deepEqual(JSON.parse(store.snapshot("teacher-main").storage[key]), []);
  console.log(
    "PASS: оплаты сохраняются, проверяются, защищены от конфликтов и скрыты от учеников.",
  );
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
