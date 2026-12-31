const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const answers = require("../answer-check.js");
const root = path.join(__dirname, "..");
const browser = vm.createContext({ window: {}, console });
vm.runInContext(
  fs.readFileSync(path.join(root, "answer-check.js"), "utf8"),
  browser,
);
const clients = [answers, browser.window.TochkaAnswers];
let assertions = 0;
const verify = (input, task, expected, label) => {
  for (const client of clients) {
    assert.equal(
      client.check(input, task),
      expected,
      `${label}: ${JSON.stringify(input)} vs ${JSON.stringify(task.answer)}`,
    );
    assertions += 1;
  }
};

for (const [expected, inputs] of [
  [
    "0,5",
    [
      ".5",
      "0.5000",
      "1/2",
      "2/4",
      "−1/−2",
      "1÷2",
      "1∕2",
      "\\frac{1}{2}",
      "\\dfrac{2}{4}",
      "$\\frac{1}{2}$",
    ],
  ],
  ["-3", ["−3", "—3,00", "-03.000", "-6/2", "-(1+2)", "-\\frac{9}{3}"]],
  [
    "32",
    [
      "+0032,000",
      "64/2",
      "2*(8+8)",
      "2×16",
      "2·16",
      "\\sqrt{1024}",
      "sqrt(1024)",
      "√(1024)",
      "32\u200B",
      "\u206032\uFEFF",
    ],
  ],
  [
    "2√3",
    ["2√(3)", "2*sqrt(3)", "2 корень(3)", "√12", "sqrt(3)*2", "\\sqrt{12}"],
  ],
  ["√3/3", ["1/√3", "1/sqrt(3)", "\\frac{\\sqrt{3}}{3}"]],
  ["0,25", ["sqrt(1/16)", "\\sqrt{\\frac{1}{16}}", "(1/2)^2"]],
  ["3", ["\\frac{1}{\\frac{1}{3}}", "√{1+8}"]],
  ["-4", ["-2^2", "−(2²)"]],
  ["4", ["(-2)^2", "2²", "√(8+8)"]],
  ["π/2", ["\\frac{\\pi}{2}", "2π/4"]],
  ["0", ["-0,000", "0/12", "1-1"]],
])
  for (const input of inputs)
    verify(input, { answer: expected }, true, "Equivalent numerical answer");

for (const [input, expected] of [
  ["0.5000000000001", "0.5"],
  ["0.4999999999999", "0.5"],
  ["9007199254740993", "9007199254740992"],
  ["9007199254740992+1", "9007199254740992"],
  ["0.0000000000001", "0"],
  ["1/3", "0.3333"],
  ["1.41", "√2"],
  ["√(3)/2", "√3/3"],
  ["1/√(3)", "√3"],
  ["-2^2", "4"],
  ["√1+3", "2"],
  ["\\sqrt{1+3}", "4"],
  ["√(12)", "2"],
  ["32+", "32"],
  ["32oops", "32"],
  ["1/0", "0"],
  ["0/0", "0"],
  ["sqrt(-1)", "0"],
  ["1^9999999", "1"],
  ["Infinity", "0"],
  ["NaN", "0"],
  ["globalThis.compromised=true", "1"],
  ["(function(){return 32})()", "32"],
  ["alert(32)", "32"],
  ["", "0"],
  [" ", "0"],
  ["(".repeat(300) + "1" + ")".repeat(300), "1"],
])
  verify(
    input,
    { answer: expected },
    false,
    "Incorrect, approximate or unsafe answer",
  );
assert.equal(globalThis.compromised, undefined);
assert.equal(browser.compromised, undefined);

const statements = {
  answer: "12",
  accepted_answers: ["12", "21"],
  oge_number: 19,
  exam: "oge",
};
for (const input of ["12", "21", "1 2"])
  verify(input, statements, true, "Statement selection");
for (const input of ["012", "+12", "12.0", "12/1", "1+11", "13", "1;2"])
  verify(
    input,
    statements,
    false,
    "Statement selection must retain identifier semantics",
  );
verify(
  "01",
  { answer: "01", question: "Запишите последовательность цифр" },
  true,
  "Leading-zero digit sequence",
);
verify(
  "1",
  { answer: "01", question: "Запишите последовательность цифр" },
  false,
  "Leading-zero digit sequence",
);
verify(
  "16/2",
  { answer: "8", oge_number: 19, exam: "ege-base" },
  true,
  "EGE task 19 is not OGE statement selection",
);
verify("1247.4", { answer: "1250 или 1247,4" }, true, "Alternative answer");
verify(
  "624/5",
  { answer: "125", accepted_answers: ["125", "124.8"] },
  true,
  "Alternative exact fraction",
);
verify(
  "7/2",
  { answer: "2", accepted_answers: ["2"] },
  false,
  "Accepted keys remain authoritative",
);

for (const [input, expected, result] of [
  ["[0;4)", "[0; 4)", true],
  ["[0;4]", "[0;4)", false],
  ["(0;4)", "[0;4)", false],
  ["[4;0)", "[0;4)", false],
  ["2", "[0;4)", false],
  ["(4;7)", "(4;7)", true],
  ["(7;4)", "(4;7)", false],
  ["1;2", "1;2", true],
  ["1", "1;2", false],
  ["2;1", "1;2", false],
  ["10√13,30√5,20√13", "10√13, 30√5, 20√13", true],
  ["10√13", "10√13, 30√5, 20√13", false],
  ["10sqrt(13),30sqrt(5),20sqrt(13)", "10√13, 30√5, 20√13", true],
  ["20sqrt(13),30sqrt(5),10sqrt(13)", "10√13, 30√5, 20√13", false],
  ["10√13.30√5.20√13", "10√13, 30√5, 20√13", false],
  ["10√(13.30)√(5.20)√13", "10√13, 30√5, 20√13", false],
  ["1.2", "1, 2", false],
  ["(-∞;1)∪(2;∞)", "(-∞;1)∪(2;∞)", true],
  ["(-∞;2)∪(1;∞)", "(-∞;1)∪(2;∞)", false],
])
  verify(
    input,
    { answer: expected },
    result,
    "Intervals and multiple answers preserve their structure",
  );

assert(assertions > 100);
