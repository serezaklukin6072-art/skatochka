const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const schedule = require("../schedule.js");
const USERS = "tochka-users-v1", CURRENT = "tochka-current-user-v1";
const MULTIPLICATION_RESULTS = "tochka-multiplication-results-v1";
const PAYMENTS = "tochka-student-payments-v1";
const MULTIPLICATION_SIZE = 20, MULTIPLICATION_XP = 10, MULTIPLICATION_DAILY_LIMIT = 3, MULTIPLICATION_PENALTY = 2000;
const shared = new Set([USERS, "tochka-groups-v1", "tochka-homework-assignments-v1", "tochka-attempts-v1", "tochka-diagnostics-v1", "tochka-schedule-events-v1", "tochka-working-hours-v1", "tochka-seasons-v1", "tochka-season-names-v1", MULTIPLICATION_RESULTS, "tochka-custom-tasks", PAYMENTS]);
const teacherMethods = new Set(["createStudent", "createParent", "updateStudent", "updateParent", "deleteStudent", "deleteParent", "createGroup", "updateGroup", "deleteGroup", "createHomeworkAssignment", "updateHomeworkAssignment", "deleteHomeworkAssignment", "reviewHomeworkAssignment", "savePrizes", "recordAttempt", "recordDiagnostic", "startMultiplicationGame", "answerMultiplicationGame"]);
const studentMethods = new Set(["recordAttempt", "recordDiagnostic", "submitHomeworkAssignment", "saveNickname", "startMultiplicationGame", "answerMultiplicationGame"]);
const { normalize, check: checkAnswer } = require("../answer-check.js");
const clean = value => JSON.parse(JSON.stringify(value ?? null, (key, item) => ["password", "passwordHash"].includes(key) ? undefined : item));
const legacyHash = value => {
  let hash = 2166136261;
  for (const char of "tochka-oge-" + value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
};
class Store {
  constructor(root, directory) {
    this.root = root;
    this.directory = directory;
    fs.mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, "tochka.sqlite"));
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY,salt TEXT,hash TEXT,legacy TEXT); CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,userId TEXT,expires INTEGER); CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,owner TEXT,name TEXT,type TEXT,size INTEGER,blob BLOB); CREATE TABLE IF NOT EXISTS multiplication_games(id TEXT PRIMARY KEY,userId TEXT NOT NULL,startedAt INTEGER NOT NULL,questions TEXT NOT NULL,currentIndex INTEGER NOT NULL DEFAULT 0,mistakes INTEGER NOT NULL DEFAULT 0);");
    this.scripts = ["auth.js", "season.js"].map(file => new vm.Script(fs.readFileSync(path.join(root, file), "utf8"), { filename: file }));
    this.bank = { window: {}, console };
    vm.createContext(this.bank);
    new vm.Script(fs.readFileSync(path.join(root, "data/bank.js"), "utf8"), { filename: "data/bank.js" }).runInContext(this.bank);
    this.tasks = new Map(Object.values(this.bank.window.OGE_TASKS).flat().map(task => [task.id, task]));
  }
  get initialized() { return Boolean(this.db.prepare("SELECT id FROM credentials WHERE id='teacher-main'").get()); }
  engine(userId) {
    const values = new Map(this.db.prepare("SELECT key,value FROM kv").all().map(row => [row.key, row.value]));
    const initial = new Map(values);
    values.set(CURRENT, userId || "");
    values.set("tochka-local-auto-login-disabled", "1");
    const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key), key: index => [...values.keys()][index], get length() { return values.size; } };
    const custom = JSON.parse(values.get("tochka-custom-tasks") || "[]");
    const courses = this.bank.window.OGE_COURSES;
    const taskLists = Object.fromEntries(Object.entries(this.bank.window.OGE_TASKS).map(([slug, tasks]) => [slug, tasks.concat(custom.filter(task => String(task.course_id) === String(courses.find(course => course.slug === slug)?.id)))]));
    const window = { ...this.bank.window, OGE_TASKS: taskLists, localStorage: storage };
    const context = vm.createContext({ window, localStorage: storage, sessionStorage: { getItem: () => null }, URL, crypto, console, location: { protocol: "http:", hostname: "server.internal" }, document: { currentScript: { src: "http://server.internal/auth.js" }, readyState: "loading", addEventListener() {} } });
    window.location = { href: "http://server.internal/index.html" };
    this.scripts.forEach(script => script.runInContext(context));
    const commit = () => {
      for (const [key, value] of values) if (key !== CURRENT && key !== "tochka-local-auto-login-disabled" && initial.get(key) !== value) this.db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
      for (const key of initial.keys()) if (!values.has(key)) this.db.prepare("DELETE FROM kv WHERE key=?").run(key);
    };
    return { auth: window.TochkaAuth, season: window.TochkaSeason, values, storage, tasks: taskLists, commit };
  }
  transaction(action) {
    if (this.db.isTransaction) return action();
    this.db.exec("BEGIN IMMEDIATE");
    try { const value = action(); this.db.exec("COMMIT"); return value; }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  password(id, password) {
    if (String(password || "").length < 8) throw new Error("Пароль должен содержать не меньше 8 символов");
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
    this.db.prepare("INSERT INTO credentials VALUES(?,?,?,NULL) ON CONFLICT(id) DO UPDATE SET salt=excluded.salt,hash=excluded.hash,legacy=NULL").run(id, salt, hash);
  }
  setup(data) {
    if (this.initialized) throw new Error("Сервер уже настроен");
    return this.transaction(() => {
      const e = this.engine("teacher-main");
      const users = JSON.parse(e.values.get(USERS));
      users[0] = { ...users[0], name: String(data.name || "Преподаватель").trim(), login: String(data.login || "teacher").trim().toLowerCase() };
      delete users[0].passwordHash;
      this.password("teacher-main", data.password);
      e.values.set(USERS, JSON.stringify(users));
      e.commit();
      return clean(users[0]);
    });
  }
  login(login, password) {
    const users = JSON.parse(this.db.prepare("SELECT value FROM kv WHERE key=?").get(USERS)?.value || "[]");
    const user = users.find(user => user.login.toLowerCase() === String(login || "").trim().toLowerCase());
    const credential = user && this.db.prepare("SELECT * FROM credentials WHERE id=?").get(user.id);
    const actual = credential?.hash ? crypto.scryptSync(String(password || ""), credential.salt, 64) : crypto.scryptSync(String(password || ""), "invalid-user", 64);
    const valid = credential?.hash ? crypto.timingSafeEqual(actual, Buffer.from(credential.hash, "hex")) : credential?.legacy && legacyHash(String(password || "")) === credential.legacy;
    if (!valid) throw new Error("Неверный логин или пароль");
    if (credential.legacy) {
      const salt = crypto.randomBytes(16).toString("hex");
      this.db.prepare("UPDATE credentials SET salt=?,hash=?,legacy=NULL WHERE id=?").run(salt, crypto.scryptSync(String(password), salt, 64).toString("hex"), user.id);
    }
    return clean(user);
  }
  session(userId) {
    const token = crypto.randomBytes(32).toString("hex");
    this.db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
    this.db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(this.tokenHash(token), userId, Date.now() + 7 * 86400000);
    return token;
  }
  tokenHash(token) { return crypto.createHash("sha256").update(String(token)).digest("hex"); }
  userForToken(token) {
    const row = this.db.prepare("SELECT userId FROM sessions WHERE token=? AND expires>?").get(this.tokenHash(token), Date.now());
    return row && this.engine(row.userId).auth.currentUser() ? row.userId : null;
  }
  logout(token) { this.db.prepare("DELETE FROM sessions WHERE token=?").run(this.tokenHash(token)); }
  multiplicationResults() {
    try {
      const value = JSON.parse(this.db.prepare("SELECT value FROM kv WHERE key=?").get(MULTIPLICATION_RESULTS)?.value || "[]");
      return Array.isArray(value) ? value : [];
    } catch (_) { return []; }
  }
  saveMultiplicationResults(results) {
    const oldest = Date.now() - 550 * 86400000;
    const cleanResults = results.filter(item => Number(item.finishedAt) >= oldest).slice(-5000);
    this.db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(MULTIPLICATION_RESULTS, JSON.stringify(cleanResults));
  }
  multiplicationQuestions() {
    const questions = [];
    for (let a = 2; a <= 9; a++) for (let b = a; b <= 9; b++) questions.push({ a, b });
    for (let index = questions.length - 1; index > 0; index--) {
      const other = crypto.randomInt(index + 1);
      [questions[index], questions[other]] = [questions[other], questions[index]];
    }
    return questions.slice(0, MULTIPLICATION_SIZE).map(item => crypto.randomInt(2) ? item : { a: item.b, b: item.a });
  }
  multiplicationDay(now = Date.now()) {
    const shifted = new Date(now + 5 * 60 * 60 * 1000);
    const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 5 * 60 * 60 * 1000;
    return { start, end: start + 86400000 };
  }
  multiplicationState(userId) {
    const e = this.engine(userId), user = e.auth.currentUser();
    const results = this.multiplicationResults();
    let users = [];
    try { users = JSON.parse(this.db.prepare("SELECT value FROM kv WHERE key=?").get(USERS)?.value || "[]"); } catch (_) {}
    const students = e.auth.students().sort((a, b) => a.id.localeCompare(b.id));
    const competitors = users.filter(item => ["student", "teacher"].includes(item.role));
    let names = {};
    try { names = JSON.parse(e.values.get("tochka-season-names-v1") || "{}"); } catch (_) {}
    const nameFor = id => competitors.find(item => item.id === id)?.role === "teacher" ? "Преподаватель" : names[id] || `Участник ${String(Math.max(0, students.findIndex(item => item.id === id)) + 1).padStart(3, "0")}`;
    const best = new Map();
    for (const result of results) {
      if (!result.eligible || !competitors.some(item => item.id === result.userId)) continue;
      const current = best.get(result.userId);
      if (!current || result.durationMs < current.durationMs || result.durationMs === current.durationMs && result.finishedAt < current.finishedAt) best.set(result.userId, result);
    }
    const leaderboard = [...best.values()].sort((a, b) => a.durationMs - b.durationMs || a.finishedAt - b.finishedAt || a.userId.localeCompare(b.userId)).map((item, index) => ({
      rank: index + 1, userId: item.userId, name: nameFor(item.userId), durationMs: item.durationMs, mistakes: item.mistakes, finishedAt: item.finishedAt, isSelf: item.userId === userId
    }));
    const personalBest = best.get(userId);
    const day = this.multiplicationDay();
    const today = results.filter(item => item.userId === userId && item.finishedAt >= day.start && item.finishedAt < day.end);
    return {
      available: ["student", "teacher"].includes(user?.role),
      questionCount: MULTIPLICATION_SIZE,
      penaltyMs: MULTIPLICATION_PENALTY,
      xpPerRun: MULTIPLICATION_XP,
      dailyRunLimit: MULTIPLICATION_DAILY_LIMIT,
      todayXp: today.reduce((sum, item) => sum + (item.xp || 0), 0),
      rewardedRunsToday: today.filter(item => item.xp > 0).length,
      personalBest: personalBest ? { durationMs: personalBest.durationMs, mistakes: personalBest.mistakes, finishedAt: personalBest.finishedAt } : null,
      leaderboard
    };
  }
  startMultiplicationGame(userId) {
    const user = this.engine(userId).auth.currentUser();
    if (!["student", "teacher"].includes(user?.role)) throw new Error("Игра доступна ученикам и преподавателю");
    const now = Date.now(), id = "multiply-" + crypto.randomUUID(), questions = this.multiplicationQuestions();
    this.db.prepare("DELETE FROM multiplication_games WHERE startedAt<? OR userId=?").run(now - 10 * 60000, userId);
    this.db.prepare("INSERT INTO multiplication_games VALUES(?,?,?,?,0,0)").run(id, userId, now, JSON.stringify(questions));
    return { id, questions, questionCount: questions.length, startedAt: now };
  }
  answerMultiplicationGame(userId, id, value) {
    const user = this.engine(userId).auth.currentUser();
    const game = this.db.prepare("SELECT * FROM multiplication_games WHERE id=? AND userId=?").get(String(id || ""), userId);
    if (!game) throw new Error("Раунд не найден. Начните заново.");
    const now = Date.now(), elapsed = now - game.startedAt;
    if (elapsed < 0 || elapsed > 10 * 60000) {
      this.db.prepare("DELETE FROM multiplication_games WHERE id=?").run(game.id);
      throw new Error("Время раунда закончилось. Начните заново.");
    }
    const questions = JSON.parse(game.questions), question = questions[game.currentIndex];
    if (!question) throw new Error("Раунд повреждён. Начните заново.");
    const answer = Number(String(value).trim());
    if (!Number.isInteger(answer) || answer < 0 || answer > 100) throw new Error("Введите целое число от 0 до 100");
    const correctAnswer = question.a * question.b;
    const correct = answer === correctAnswer;
    const mistakes = game.mistakes + (correct ? 0 : 1);
    const nextIndex = game.currentIndex + 1;
    if (nextIndex < questions.length) {
      this.db.prepare("UPDATE multiplication_games SET currentIndex=?,mistakes=? WHERE id=?").run(nextIndex, mistakes, game.id);
      return { correct, correctAnswer: correct ? undefined : correctAnswer, completed: false, index: nextIndex, mistakes };
    }
    const rawDurationMs = Math.max(0, elapsed), durationMs = rawDurationMs + mistakes * MULTIPLICATION_PENALTY;
    const participant = ["student", "teacher"].includes(user?.role);
    const rewardedParticipant = user?.role === "student";
    const eligible = participant && rawDurationMs >= 6000;
    const day = this.multiplicationDay(now), results = this.multiplicationResults();
    const rewarded = results.filter(item => item.userId === userId && item.finishedAt >= day.start && item.finishedAt < day.end && item.xp > 0).length;
    const xp = rewardedParticipant && eligible && rewarded < MULTIPLICATION_DAILY_LIMIT ? MULTIPLICATION_XP : 0;
    const result = { id: game.id, userId, finishedAt: now, rawDurationMs, durationMs, mistakes, xp, eligible };
    if (participant) {
      results.push(result);
      this.saveMultiplicationResults(results);
    }
    this.db.prepare("DELETE FROM multiplication_games WHERE id=?").run(game.id);
    const state = this.multiplicationState(userId);
    const rank = state.leaderboard.find(item => item.userId === userId)?.rank || null;
    return { correct, correctAnswer: correct ? undefined : correctAnswer, completed: true, ...result, xpAwarded: xp, rank, state };
  }
  rpc(userId, method, args = []) {
    return this.transaction(() => {
      const e = this.engine(userId), user = e.auth.currentUser();
      if (!user || !(user.role === "teacher" ? teacherMethods.has(method) : user.role === "student" && studentMethods.has(method))) throw new Error("Недостаточно прав");
      args = JSON.parse(JSON.stringify(args));
      if (method === "startMultiplicationGame") return this.startMultiplicationGame(userId);
      if (method === "answerMultiplicationGame") return this.answerMultiplicationGame(userId, args[0], args[1]);
      if (["deleteStudent", "deleteParent"].includes(method) && args[0] === "teacher-main") throw new Error("Нельзя удалить преподавателя");
      if (["createStudent", "createParent", "updateStudent", "updateParent", "updateGroup", "createGroup"].includes(method)) {
        const patch = args[method.startsWith("update") ? 1 : 0] || {};
        for (const key of ["role", "id", "passwordHash", "createdAt"]) delete patch[key];
        if ((method.startsWith("create") && ["createStudent", "createParent"].includes(method)) || patch.password) {
          if (String(patch.password || "").length < 8) throw new Error("Пароль должен содержать не меньше 8 символов");
        }
      }
      if (method === "recordAttempt") {
        const data = args[0], task = e.tasks[data?.courseSlug]?.find(item => item.id === data.taskId);
        if (!task) throw new Error("Задание не найдено");
        const assignment = data.assignmentId && e.auth.homeworkForStudent(userId).find(work => work.id === data.assignmentId && work.courseSlug === data.courseSlug && work.taskIds.includes(task.id));
        if (data.assignmentId ? !assignment || assignment.status === "archived" || assignment.submissions?.[userId] : !e.auth.canAccess(data.courseSlug)) throw new Error("Задание недоступно");
        const manual = (task.exam?.startsWith("ege-") ? task.manual : Number(task.oge_number) >= 20) || !String(task.answer ?? "").trim();
        const photo = String(data.attachmentDataUrl || "");
        if (photo && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo) || photo.length > 4 * 1024 * 1024)) throw new Error("Некорректное фото решения");
        data.correctAnswer = task.answer || "";
        data.ogeNumber = task.oge_number;
        data.topic = task.verified_topic || task.topic;
        data.correct = manual ? null : checkAnswer(data.value, task);
        data.status = manual ? photo ? "manual" : "photo_missing" : data.correct ? "correct" : "wrong";
      }
      if (method === "recordDiagnostic") {
        const ids = ["bankv3_6_1", "bankv3_9_1", "bankv3_12_1", "bankv3_15_1", "bankv3_16_1"];
        const data = args[0] || {};
        data.answers = ids.map(id => {
          const task = this.tasks.get(id), input = (data.answers || []).find(item => item.taskId === id);
          return { taskId: id, ogeNumber: task.oge_number, topic: task.topic, area: task.oge_number >= 15 ? "Геометрия" : "Алгебра", value: String(input?.value || ""), correctAnswer: task.answer, correct: checkAnswer(input?.value, task) };
        });
        data.totalCorrect = data.answers.filter(row => row.correct).length;
        data.totalPercent = data.totalCorrect * 20;
        for (const [key, area] of [["algebra", "Алгебра"], ["geometry", "Геометрия"]]) {
          const items = data.answers.filter(row => row.area === area), correct = items.filter(row => row.correct).length;
          data[key] = { correct, total: items.length, percent: Math.round(correct / items.length * 100) };
        }
        data.durationSeconds = Math.max(0, Math.min(720, Number(data.durationSeconds) || 0));
        args[0] = data;
      }
      if (method === "submitHomeworkAssignment") {
        const assignment = e.auth.homeworkForStudent(userId).find(work => work.id === args[0]);
        if (assignment?.kind === "pdf") {
          const data = args[1] || {}, list = data.files || (data.file ? [data.file] : []);
          data.files = list.map(file => {
            const record = this.db.prepare("SELECT id,owner,name,type,size FROM files WHERE id=? AND owner=?").get(file.id, userId);
            if (!record) throw new Error("Сначала загрузите файл решения");
            return record;
          });
          args[1] = data;
        }
      }
      if (["createHomeworkAssignment", "updateHomeworkAssignment"].includes(method)) {
        const work = method === "createHomeworkAssignment" ? args[0] : { ...e.auth.homeworkAssignments().find(item => item.id === args[0]), ...args[1] };
        if (work && work.kind !== "pdf") {
          if (!e.tasks[work.courseSlug] || !Array.isArray(work.taskIds) || !work.taskIds.length || work.taskIds.some(id => !e.tasks[work.courseSlug].some(task => task.id === id))) throw new Error("В работе есть задание, которого нет в выбранном курсе");
        }
      }
      if (method === "createHomeworkAssignment" && args[0]?.kind === "pdf") {
        const file = this.db.prepare("SELECT id,name,type,size FROM files WHERE id=? AND owner=?").get(args[0].pdf?.id, userId);
        if (!file || file.type !== "application/pdf") throw new Error("Сначала загрузите PDF задания");
        args[0].pdf = file;
        if (args[0].answerPdf?.id) {
          const answerFile = this.db.prepare("SELECT id,name,type,size FROM files WHERE id=? AND owner=?").get(args[0].answerPdf.id, userId);
          if (!answerFile || answerFile.type !== "application/pdf") throw new Error("Не удалось прикрепить PDF с ответами");
          args[0].answerPdf = answerFile;
        }
      }
      const target = ["savePrizes", "saveNickname"].includes(method) ? e.season : e.auth;
      const result = target[method](...args);
      if (["createStudent", "createParent", "updateStudent", "updateParent"].includes(method)) {
        const password = args[method.startsWith("update") ? 1 : 0]?.password;
        if (password) { this.password(result.id, password); this.db.prepare("DELETE FROM sessions WHERE userId=?").run(result.id); }
        const users = JSON.parse(e.values.get(USERS)).map(item => { delete item.passwordHash; return item; });
        e.values.set(USERS, JSON.stringify(users));
      }
      if (["deleteStudent", "deleteParent"].includes(method)) {
        this.db.prepare("DELETE FROM credentials WHERE id=?").run(args[0]);
        this.db.prepare("DELETE FROM sessions WHERE userId=?").run(args[0]);
        if (method === "deleteStudent") {
          const payments = JSON.parse(e.values.get(PAYMENTS) || "[]").filter(payment => payment.studentId !== args[0]);
          e.values.set(PAYMENTS, JSON.stringify(payments));
        }
      }
      e.commit();
      return clean(result);
    });
  }
  snapshot(userId) {
    if (!userId) return { user: null, storage: {}, setupRequired: !this.initialized };
    const e = this.engine(userId), user = e.auth.currentUser();
    if (!user) return { user: null, storage: {} };
    const teacher = user.role === "teacher", allowed = new Set(user.role === "parent" ? user.studentIds : [userId]);
    const allowedGroups = new Set([...allowed].flatMap(id => e.auth.groupsForStudent(id).map(group => group.id)));
    const seasons = {};
    if (!teacher) for (const month of e.season.months()) {
      const model = e.season.model(month);
      model.rows = model.rows.map(row => allowed.has(row.student.id) ? row : {
        student: { id: row.student.id, role: "student", name: e.season.nickname(row.student.id) },
        xp: row.xp,
        rank: row.rank,
        level: row.level,
        work: [],
        assigned: [],
        weekly: [],
        events: []
      });
      model.leaders = model.rows.filter(row => row.xp > 0).slice(0, 3);
      seasons[month] = clean(model);
    }
    const storage = {};
    const assigned = new Set([...allowed].flatMap(id => e.auth.homeworkForStudent(id).map(work => work.id)));
    for (const [key, raw] of e.values) {
      if (key === CURRENT) { storage[key] = userId; continue; }
      if (!teacher && [PAYMENTS, MULTIPLICATION_RESULTS].includes(key)) continue;
      const courseData = teacher && key.startsWith("tochka-course-") || [...allowed].some(id => key.startsWith("tochka-course-" + id + "-"));
      const progressData = teacher && key.startsWith("tochka-progress-profile-") || [...allowed].some(id => key === "tochka-progress-profile-" + id);
      if (!shared.has(key) && !courseData && !progressData) continue;
      let value;
      try { value = JSON.parse(raw); } catch (_) { continue; }
      if (key === USERS) value = value.filter(item => teacher || item.id === userId || allowed.has(item.id)).map(clean);
      if (!teacher && ["tochka-attempts-v1", "tochka-diagnostics-v1"].includes(key)) value = value.filter(item => allowed.has(item.userId)).map(item => { const row = { ...item }; delete row.correctAnswer; return row; });
      if (!teacher && key === "tochka-groups-v1") value = value.filter(item => item.studentIds.some(id => allowed.has(id))).map(item => ({ ...item, studentIds: item.studentIds.filter(id => allowed.has(id)) }));
      if (!teacher && key === "tochka-homework-assignments-v1") value = value.filter(item => assigned.has(item.id)).map(item => {
        const row = { ...item, studentIds: item.studentIds.filter(id => allowed.has(id)), submissions: Object.fromEntries(Object.entries(item.submissions || {}).filter(([id]) => allowed.has(id))), reviews: Object.fromEntries(Object.entries(item.reviews || {}).filter(([id]) => allowed.has(id))) };
        delete row.answerPdf;
        return row;
      });
      if (!teacher && key === "tochka-schedule-events-v1") value = value.filter(item => item.studentId === "all" || allowed.has(item.studentId) || allowedGroups.has(item.groupId)).map(item => schedule.publicEvent(item, allowed));
      storage[key] = JSON.stringify(clean(value));
    }
    return { user: clean(user), storage, seasons, multiplication: this.multiplicationState(userId), setupRequired: false };
  }
  setStorage(userId, key, value, expected) {
    const e = this.engine(userId), user = e.auth.currentUser();
    const ownProgress = key === "tochka-progress-profile-" + userId;
    const teacherProgress = user?.role === "teacher" && key.startsWith("tochka-progress-profile-");
    const teacherStorage = ["tochka-schedule-events-v1", "tochka-working-hours-v1", "tochka-custom-tasks", PAYMENTS];
    if (!user || !((user.role === "teacher" && teacherStorage.includes(key)) || key.startsWith("tochka-course-" + userId + "-") || ownProgress || teacherProgress)) throw new Error("Недостаточно прав");
    if (String(value).length > 2 * 1024 * 1024) throw new Error("Слишком большой объём данных");
    const parsed = JSON.parse(value);
    if (key.startsWith("tochka-progress-profile-")) {
      const validExam = ["oge", "ege-base", "ege-profile"].includes(parsed?.exam);
      const max = parsed?.exam === "oge" ? 31 : parsed?.exam === "ege-base" ? 21 : 100;
      if (!validExam || (parsed.goal !== null && (!Number.isFinite(Number(parsed.goal)) || Number(parsed.goal) < 1 || Number(parsed.goal) > max)) || (parsed.examDate && !/^\d{4}-\d{2}-\d{2}$/.test(parsed.examDate))) throw new Error("Проверьте цель и дату экзамена");
    }
    if (teacherStorage.includes(key) && expected !== undefined && expected !== (this.db.prepare("SELECT value FROM kv WHERE key=?").get(key)?.value ?? null)) throw new Error("Данные изменились в другом окне. Обновите страницу перед сохранением.");
    if (key === "tochka-schedule-events-v1") {
      schedule.validate(parsed);
      for (const id of schedule.fileIds(parsed)) if (!this.db.prepare("SELECT id FROM files WHERE id=? AND owner=?").get(id, userId)) throw new Error("Файл занятия не найден");
    }
    if (key === "tochka-custom-tasks") {
      if (!Array.isArray(parsed) || new Set(parsed.map(task => task.id)).size !== parsed.length || parsed.some(task => !/^(custom|imported)-[a-zA-Z0-9-]+$/.test(task.id) || !String(task.text || "").trim() || !this.bank.window.OGE_COURSES.some(course => String(course.id) === String(task.course_id)))) throw new Error("Проверьте идентификаторы, курс и текст пользовательских заданий");
      const assigned = new Set(e.auth.homeworkAssignments().flatMap(work => work.taskIds || []));
      for (const task of JSON.parse(e.values.get(key) || "[]")) if (assigned.has(task.id) && JSON.stringify(parsed.find(item => item.id === task.id)) !== JSON.stringify(task)) throw new Error("Задача уже выдана в ДЗ. Создайте новую, чтобы сохранить условия и архив учеников.");
    }
    if (key === PAYMENTS) {
      const studentIds = new Set(e.auth.students().map(student => student.id));
      const validDate = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const [year, month, day] = value.split("-").map(Number);
        const parsedDate = new Date(Date.UTC(year, month - 1, day));
        return parsedDate.getUTCFullYear() === year && parsedDate.getUTCMonth() === month - 1 && parsedDate.getUTCDate() === day;
      };
      const invalid = !Array.isArray(parsed) || parsed.length > 10000 || new Set(parsed.map(payment => payment.id)).size !== parsed.length || parsed.some(payment => {
        const lessonPackage = payment.type === "lessons";
        const monthly = payment.type === "monthly";
        const legacyMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(payment.period || ""));
        const validRange = validDate(String(payment.validFrom || "")) && validDate(String(payment.validUntil || "")) && payment.validFrom <= payment.validUntil;
        return !/^payment-[a-zA-Z0-9-]+$/.test(String(payment.id || ""))
          || !studentIds.has(payment.studentId)
          || (!lessonPackage && !monthly)
          || !Number.isSafeInteger(payment.amountKopecks) || payment.amountKopecks < 1 || payment.amountKopecks > 100000000
          || !validDate(String(payment.paidAt || ""))
          || String(payment.note || "").length > 500
          || lessonPackage && (!Number.isInteger(payment.lessons) || payment.lessons < 1 || payment.lessons > 500 || !Number.isInteger(payment.usedLessons) || payment.usedLessons < 0 || payment.usedLessons > payment.lessons)
          || monthly && !legacyMonth && !validRange;
      });
      if (invalid) throw new Error("Проверьте сумму, дату и параметры оплаты");
    }
    this.db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }
  upload(userId, file) {
    const blob = Buffer.from(file.base64 || "", "base64"), type = String(file.type), name = String(file.name || "file").slice(0, 200);
    const valid = type === "application/pdf" ? blob.subarray(0, 5).toString() === "%PDF-" : type === "image/png" ? blob.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71])) : type === "image/jpeg" ? blob[0] === 255 && blob[1] === 216 && blob[2] === 255 : type === "image/webp" && blob.subarray(0, 4).toString() === "RIFF" && blob.subarray(8, 12).toString() === "WEBP";
    if (!valid || !blob.length || blob.length > 25 * 1024 * 1024) throw new Error("Нужен PDF или фото размером до 25 МБ");
    const user = this.engine(userId).auth.currentUser();
    if (!["teacher", "student"].includes(user?.role)) throw new Error("Недостаточно прав");
    const id = "file-" + crypto.randomUUID();
    this.db.prepare("INSERT INTO files VALUES(?,?,?,?,?,?)").run(id, userId, name, type, blob.length, blob);
    return { id, name, type, size: blob.length };
  }
  file(userId, id) {
    const record = this.db.prepare("SELECT * FROM files WHERE id=?").get(id);
    if (!record) throw new Error("Файл не найден");
    const e = this.engine(userId), user = e.auth.currentUser();
    const ids = user?.role === "parent" ? user.studentIds : [userId];
    const lessons = JSON.parse(e.values.get("tochka-schedule-events-v1") || "[]");
    const groupIds = new Set(ids.flatMap(pupil => e.auth.groupsForStudent(pupil).map(group => group.id)));
    const allowed = user?.role === "teacher" || record.owner === userId || ids.some(pupil => e.auth.homeworkForStudent(pupil).some(work => work.pdf?.id === id || (work.submissions?.[pupil]?.files || [work.submissions?.[pupil]?.file]).some(file => file?.id === id)) || lessons.some(event => (event.studentId === pupil || event.studentId === "all" || groupIds.has(event.groupId)) && (event.files || []).some(file => file.id === id)));
    if (!allowed) throw new Error("Недостаточно прав");
    return record;
  }
  removeFile(userId, id) {
    const record = this.file(userId, id), e = this.engine(userId);
    const used = e.auth.homeworkAssignments().some(work => work.pdf?.id === id || work.answerPdf?.id === id || Object.values(work.submissions || {}).some(item => (item.files || [item.file]).some(file => file?.id === id)));
    if (used || schedule.fileIds(JSON.parse(e.values.get("tochka-schedule-events-v1") || "[]")).includes(id) || record.owner !== userId) throw new Error("Нельзя удалить прикреплённый файл");
    this.db.prepare("DELETE FROM files WHERE id=?").run(id);
  }
  exportData(userId) {
    if (this.engine(userId).auth.currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    return { format: "tochka-backup-v1", storage: Object.fromEntries(this.db.prepare("SELECT key,value FROM kv").all().map(row => [row.key, row.value])), credentials: this.db.prepare("SELECT * FROM credentials WHERE id!='teacher-main'").all(), files: this.db.prepare("SELECT * FROM files").all().map(file => ({ ...file, blob: undefined, base64: Buffer.from(file.blob).toString("base64") })) };
  }
  importData(userId, data) {
    if (this.engine(userId).auth.currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    if (data?.format !== "tochka-backup-v1" || !data.storage || !Array.isArray(data.files)) throw new Error("Некорректный файл переноса");
    const current = this.engine(userId);
    if (current.auth.students().length || current.auth.groups().length || current.auth.homeworkAssignments().length) throw new Error("Перенос доступен только в пустой кабинет. Текущие данные не изменены.");
    const incoming = JSON.parse(data.storage[USERS] || "[]").filter(user => ["student", "parent"].includes(user.role));
    const names = new Set([current.auth.currentUser().login.toLowerCase()]), ids = new Set(["teacher-main"]);
    for (const user of incoming) {
      if (!user.id || ids.has(user.id) || !user.login || names.has(user.login.toLowerCase())) throw new Error("Повторяющийся или пустой аккаунт в резервной копии");
      ids.add(user.id); names.add(user.login.toLowerCase());
    }
    fs.writeFileSync(path.join(this.directory, "before-import-" + Date.now() + ".json"), JSON.stringify(this.exportData(userId)), { mode: 0o600 });
    return this.transaction(() => {
      for (const [key, value] of Object.entries(data.storage)) {
        if (key === USERS || !shared.has(key) && !key.startsWith("tochka-course-")) continue;
        JSON.parse(value);
        this.db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
      }
      for (const user of incoming) {
        const modern = data.credentials?.find(item => item.id === user.id);
        if (modern?.hash && /^[0-9a-f]{128}$/.test(modern.hash) && /^[0-9a-f]{32}$/.test(modern.salt)) this.db.prepare("INSERT INTO credentials VALUES(?,?,?,NULL)").run(user.id, modern.salt, modern.hash);
        else if (user.passwordHash || modern?.legacy) this.db.prepare("INSERT INTO credentials VALUES(?,NULL,NULL,?)").run(user.id, String(user.passwordHash || modern.legacy));
        else throw new Error("Для аккаунта " + user.login + " не найден пароль");
        delete user.passwordHash;
      }
      this.db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(USERS, JSON.stringify([current.auth.currentUser(), ...incoming]));
      const works = this.engine(userId).auth.homeworkAssignments();
      for (const file of data.files) {
        if (!file.id || !file.base64) throw new Error("Повреждённый файл в резервной копии");
        const blob = Buffer.from(file.base64, "base64");
        if (!blob.length || blob.length > 25 * 1024 * 1024 || !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Недопустимый файл в резервной копии");
        const submittedBy = works.flatMap(work => Object.entries(work.submissions || {})).find(([, item]) => (item.files || [item.file]).some(item => item?.id === file.id))?.[0];
        this.db.prepare("INSERT INTO files VALUES(?,?,?,?,?,?)").run(file.id, ids.has(submittedBy) ? submittedBy : "teacher-main", String(file.name || "file"), file.type, blob.length, blob);
      }
      const referenced = works.flatMap(work => [work.pdf?.id, work.answerPdf?.id, ...Object.values(work.submissions || {}).flatMap(item => (item.files || [item.file]).map(file => file?.id))]).filter(Boolean).concat(schedule.fileIds(JSON.parse(this.engine(userId).values.get("tochka-schedule-events-v1") || "[]")));
      for (const id of referenced) if (!this.db.prepare("SELECT id FROM files WHERE id=?").get(id)) throw new Error("В резервной копии отсутствует вложение " + id + ". Перенос отменён.");
      return { students: incoming.filter(user => user.role === "student").length, files: data.files.length };
    });
  }
  close() { this.db.close(); }
}
module.exports = { Store, shared, normalize };
