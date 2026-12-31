(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TochkaAnswers = api;
})(typeof window === "object" ? window : globalThis, function () {
  // Rewrite only recognised notation. The expression reader below never executes input.
  function latex(value) {
    let text = String(value ?? "");
    if (text.length > 1024) return text;
    for (let pass = 0; pass < 16; pass += 1) {
      const previous = text;
      text = text.replace(/\\(?:dfrac|tfrac|frac)\s*\{([^{}]+)\}\s*\{([^{}]+)\}/gi, "(($1)/($2))")
        .replace(/\\sqrt\s*\{([^{}]+)\}/gi, "√($1)")
        .replace(/√\s*\{([^{}]+)\}/g, "√($1)");
      if (text === previous) break;
    }
    return text.replace(/\\(?:left|right)\b/g, "").replace(/\\(?:cdot|times)\b/g, "*")
      .replace(/\\div\b/g, "/").replace(/\\pi\b/g, "π")
      .replace(/\\(?:,|;|!|quad\b|qquad\b)/g, " ")
      .replace(/^\s*\$([\s\S]*)\$\s*$/, "$1").replace(/^\s*\\\(([\s\S]*)\\\)\s*$/, "$1");
  }
  function normalize(value) {
    return latex(value)
      .replace(/[−–—\uF02D]/g, "-").replace(/\uF02B/g, "+").replace(/\uF0A5/g, "∞")
      .replace(/\uF028/g, "(").replace(/\uF029/g, ")").replace(/\uF05B/g, "[").replace(/\uF05D/g, "]")
      .replace(/\uF07B/g, "{").replace(/\uF07D/g, "}").replace(/\uF0C8/g, "∪")
      .replace(/(?:\\sqrt|sqrt|корень)/gi, "√")
      .replace(/(?:\binfinity\b|\binf\b|бесконечность)/gi, "∞")
      .replace(/(^|[^a-zа-я])oo(?=$|[^a-zа-я])/gi, "$1∞")
      .replace(/[×·⋅]/g, "*").replace(/[÷∕⁄]/g, "/")
      .replace(/²/g, "^2").replace(/³/g, "^3")
      .trim().toLowerCase().replace(/ё/g, "е").replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, "").replace(/,/g, ".").replace(/[₽%]/g, "");
  }
  function canonical(value) {
    const text = normalize(value);
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return text;
    let [integer, fraction = ""] = text.replace(/^[+-]/, "").split(".");
    integer = integer.replace(/^0+(?=\d)/, "");
    fraction = fraction.replace(/0+$/, "");
    return (text.startsWith("-") && (integer !== "0" || fraction) ? "-" : "") + integer + (fraction ? "." + fraction : "");
  }

  function gcd(a, b) {
    a = a < 0n ? -a : a;
    while (b) [a, b] = [b, a % b];
    return a;
  }
  function rational(n, d = 1n) {
    if (!d || n.toString().length > 512 || d.toString().length > 512) throw new Error("Invalid number");
    if (d < 0n) { n = -n; d = -d; }
    const divisor = gcd(n, d);
    return { n: n / divisor, d: d / divisor };
  }
  const numeric = value => "n" in value ? Number(value.n) / Number(value.d) : value.value;
  function approximate(value) {
    if (!Number.isFinite(value)) throw new Error("Invalid number");
    return { value };
  }
  function operation(left, right, op) {
    if ("n" in left && "n" in right) {
      if (op === "+") return rational(left.n * right.d + right.n * left.d, left.d * right.d);
      if (op === "-") return rational(left.n * right.d - right.n * left.d, left.d * right.d);
      if (op === "*") return rational(left.n * right.n, left.d * right.d);
      return rational(left.n * right.d, left.d * right.n);
    }
    const a = numeric(left), b = numeric(right);
    return approximate(op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : a / b);
  }
  function integerRoot(n) {
    if (n < 0n) throw new Error("Negative root");
    if (n < 2n) return n;
    let root = n, next = (root + 1n) / 2n;
    while (next < root) { root = next; next = (root + n / root) / 2n; }
    return root;
  }
  function squareRoot(value) {
    if ("n" in value) {
      const n = integerRoot(value.n), d = integerRoot(value.d);
      if (n * n === value.n && d * d === value.d) return rational(n, d);
    }
    return approximate(Math.sqrt(numeric(value)));
  }
  function expression(value) {
    const source = normalize(value);
    if (!source || source.length > 256) return null;
    const tokens = source.match(/\d+(?:\.\d*)?|\.\d+|π|√|[()+*/^\-]/g) || [];
    if (tokens.length > 128 || tokens.join("") !== source) return null;
    let cursor = 0, depth = 0;
    const peek = () => tokens[cursor];
    function primary() {
      if (++depth > 32) throw new Error("Expression too deep");
      const token = tokens[cursor++];
      let result;
      if (token === "(") {
        result = sum();
        if (tokens[cursor++] !== ")") throw new Error("Missing bracket");
      } else if (token === "√") {
        // An unbracketed root covers its next atom, not a following divisor.
        result = squareRoot(primary());
      } else if (token === "π") result = approximate(Math.PI);
      else if (token && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) {
        const [integer, fraction = ""] = token.split(".");
        result = rational(BigInt((integer || "0") + fraction), 10n ** BigInt(fraction.length));
      } else throw new Error("Invalid expression");
      depth -= 1;
      return result;
    }
    function power() {
      const base = primary();
      if (peek() !== "^") return base;
      cursor += 1;
      const exponent = unary();
      if (!("n" in exponent) || exponent.d !== 1n || exponent.n < -12n || exponent.n > 12n) throw new Error("Invalid power");
      if ("n" in base) return exponent.n < 0n
        ? rational(base.d ** -exponent.n, base.n ** -exponent.n)
        : rational(base.n ** exponent.n, base.d ** exponent.n);
      return approximate(numeric(base) ** Number(exponent.n));
    }
    function unary() {
      if (peek() === "+" || peek() === "-") {
        const sign = tokens[cursor++], result = unary();
        return sign === "-" ? operation(rational(-1n), result, "*") : result;
      }
      return power();
    }
    function product() {
      let result = unary();
      while (peek() === "*" || peek() === "/" || peek() === "√" || peek() === "π" || peek() === "(") {
        const op = peek() === "*" || peek() === "/" ? tokens[cursor++] : "*";
        result = operation(result, unary(), op);
      }
      return result;
    }
    function sum() {
      let result = product();
      while (peek() === "+" || peek() === "-") {
        const op = tokens[cursor++];
        result = operation(result, product(), op);
      }
      return result;
    }
    try {
      const result = sum();
      return cursor === tokens.length ? result : null;
    } catch (_) { return null; }
  }
  function equivalent(left, right) {
    if (/,\s+/.test(String(right))) {
      const expected = String(right).split(/,\s+/);
      const incoming = String(left).split(/,\s+/.test(String(left)) ? /,\s+/ : /,/);
      return incoming.length === expected.length && expected.every((item, index) => equivalent(incoming[index], item));
    }
    if (canonical(left) === canonical(right)) return true;
    // A comma between listed answers is not a decimal point, and tuple/interval
    // endpoints must never collapse into one scalar expression.
    if (/[;\[\]∪]/.test(normalize(right))) return false;
    const a = expression(left), b = expression(right);
    if (!a || !b) return false;
    if ("n" in a && "n" in b) return a.n === b.n && a.d === b.d;
    const x = numeric(a), y = numeric(b), scale = Math.max(Math.abs(x), Math.abs(y));
    return Number.isFinite(x) && Number.isFinite(y) && (x === y || Math.abs(x - y) <= Math.min(1e-10, scale * 1e-12));
  }
  function sequenceTask(task) {
    const exam = String(task.exam || task.course_id || task.id || "");
    if (Number(task.oge_number) === 19 && !/^ege-/i.test(exam)) return true;
    if (/^(?:sequence|choice|choices|digits)$/.test(task.answerKind || task.answer_kind || "")) return true;
    const statement = [task.text, task.question, task.statement_md].filter(Boolean).join(" ");
    return /последовательност[ьи].{0,100}цифр|номера?\s+(?:верных|правильных|выбранных)\s+(?:утверждений|ответов)/is.test(statement);
  }
  function check(value, task) {
    if (!String(value ?? "").trim() || !task) return false;
    const answers = Array.isArray(task.accepted_answers) && task.accepted_answers.length ? task.accepted_answers : String(task.answer ?? "").split(/\s+или\s+/i);
    const sequence = sequenceTask(task);
    return answers.some(answer => String(answer ?? "").trim() && (sequence
      ? normalize(value) === normalize(answer)
      : equivalent(value, answer)));
  }
  return { normalize, canonical, check };
});
