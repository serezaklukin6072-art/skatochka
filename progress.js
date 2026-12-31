(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.TochkaProgress = api;
})(typeof window !== "undefined" ? window : null, function () {
  const DAY = 86400000;
  const EXAMS = {
    oge: { label: "ОГЭ", maxScore: 31, lines: 25 },
    "ege-base": { label: "ЕГЭ база", maxScore: 21, lines: 21 },
    "ege-profile": { label: "ЕГЭ профиль", maxScore: 100, lines: 20 }
  };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
  const dateValue = value => {
    const date = new Date(value || 0);
    return Number.isFinite(date.getTime()) ? date : new Date(0);
  };
  const dateKey = value => {
    const date = dateValue(value);
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
  };
  const weekStart = value => {
    const date = dateValue(value);
    date.setHours(0, 0, 0, 0);
    const day = date.getDay() || 7;
    date.setDate(date.getDate() - day + 1);
    return date;
  };
  const weekKey = value => dateKey(weekStart(value));
  const isExamCourse = (slug, exam) => exam === "oge" ? !String(slug || "").startsWith("ege-") : String(slug || "") === exam;
  const lineNumber = item => Number(item?.ogeNumber ?? item?.oge_number ?? item?.exam_number ?? item?.number ?? 0);
  const topicName = item => String(item?.verified_topic || item?.topic || item?.lesson || "Без темы").trim() || "Без темы";
  const uniqueBy = (rows, key) => {
    const seen = new Set();
    return rows.filter(row => { const value = key(row); if (seen.has(value)) return false; seen.add(value); return true; });
  };

  function levelForXP(totalXP) {
    const total = Math.max(0, Math.floor(Number(totalXP) || 0));
    let level = 1, floor = 0, step = 100;
    while (total >= floor + step && level < 100) {
      floor += step;
      level += 1;
      step = 100 + (level - 1) * 50;
    }
    return {
      level,
      totalXP: total,
      currentXP: total - floor,
      nextXP: step,
      remainingXP: Math.max(0, step - (total - floor)),
      progress: clamp(Math.round((total - floor) / step * 100), 0, 100)
    };
  }

  function examFromCourse(slug) {
    const value = String(slug || "");
    if (value === "ege-profile" || value.startsWith("ege-profile-")) return "ege-profile";
    if (value === "ege-base" || value.startsWith("ege-base-")) return "ege-base";
    return value ? "oge" : "";
  }

  function inferredExam(source = {}, studentId, attempts = []) {
    const student = (source.students || []).find(item => item.id === studentId);
    const studentGroups = (source.groups || []).filter(group => (group.studentIds || []).includes(studentId));
    const groupIds = new Set(studentGroups.map(group => group.id));
    const targeted = work => (work.studentIds || []).includes(studentId) || (work.groupIds || []).some(id => groupIds.has(id));
    const activeAssignmentExam = [...(source.assignments || [])]
      .filter(work => work.status !== "archived" && targeted(work))
      .sort((a, b) => dateValue(b.updatedAt || b.createdAt) - dateValue(a.updatedAt || a.createdAt))
      .map(work => examFromCourse(work.courseSlug))
      .find(exam => exam.startsWith("ege-"));
    if (activeAssignmentExam) return activeAssignmentExam;

    const availableExams = [...new Set([
      ...(student?.courseSlugs || []),
      ...studentGroups.flatMap(group => group.courseSlugs || [])
    ].map(examFromCourse).filter(exam => exam.startsWith("ege-")))];
    if (availableExams.length === 1) return availableExams[0];

    const attemptedExam = attempts.map(item => examFromCourse(item.courseSlug)).find(exam => exam.startsWith("ege-"));
    if (attemptedExam) return attemptedExam;
    const classNumber = Number(/\d+/.exec(String(student?.className || ""))?.[0] || 0);
    return classNumber >= 10 ? "ege-profile" : "oge";
  }

  function normalizePreferences(value = {}, attempts = [], fallbackExam = "") {
    const inferred = EXAMS[fallbackExam] ? fallbackExam
      : attempts.map(item => examFromCourse(item.courseSlug)).find(exam => exam.startsWith("ege-")) || "oge";
    const exam = EXAMS[value.exam] ? value.exam : inferred;
    const max = EXAMS[exam].maxScore;
    const goal = Number.isFinite(Number(value.goal)) && Number(value.goal) > 0 ? clamp(Number(value.goal), 1, max) : null;
    const examDate = /^\d{4}-\d{2}-\d{2}$/.test(String(value.examDate || "")) ? value.examDate : "";
    return { exam, goal, examDate, leaderboard: value.leaderboard !== false };
  }

  function scopedAttempts(source, studentId, exam) {
    return (source.attempts || [])
      .filter(item => item.userId === studentId && !item.teacherPreview && item.status !== "photo_missing" && isExamCourse(item.courseSlug, exam))
      .sort((a, b) => dateValue(a.timestamp) - dateValue(b.timestamp));
  }

  function assignmentsFor(source, studentId, exam) {
    const groupIds = new Set((source.groups || []).filter(group => (group.studentIds || []).includes(studentId)).map(group => group.id));
    return (source.assignments || []).filter(work => {
      const assigned = (work.studentIds || []).includes(studentId) || (work.groupIds || []).some(id => groupIds.has(id)) || work.submissions?.[studentId] || work.reviews?.[studentId] || work.season?.studentIds?.includes(studentId);
      return assigned && (work.kind === "pdf" || isExamCourse(work.courseSlug, exam));
    });
  }

  function topicMastery(attempts) {
    const groups = new Map();
    attempts.filter(item => item.correct === true || item.correct === false).forEach(item => {
      const topic = topicName(item);
      if (!groups.has(topic)) groups.set(topic, []);
      groups.get(topic).push(item);
    });
    return [...groups].map(([topic, rows]) => {
      const ordered = [...rows].sort((a, b) => dateValue(a.timestamp) - dateValue(b.timestamp));
      const latest = new Map();
      ordered.forEach(item => latest.set(`${item.courseSlug || ""}:${item.taskId}`, item));
      const latestRows = [...latest.values()];
      const latestAccuracy = latestRows.filter(item => item.correct).length / Math.max(1, latestRows.length);
      const accuracy = rows.filter(item => item.correct).length / Math.max(1, rows.length);
      const coverage = Math.min(1, latestRows.length / 5);
      const mastery = Math.round((latestAccuracy * .55 + accuracy * .35 + coverage * .10) * 100);
      const corrected = [...new Set(ordered.filter(item => item.correct && ordered.some(old => old.taskId === item.taskId && old.correct === false && dateValue(old.timestamp) < dateValue(item.timestamp))).map(item => item.taskId))].length;
      return { topic, mastery, accuracy: Math.round(accuracy * 100), solved: latestRows.length, attempts: rows.length, errors: rows.filter(item => !item.correct).length, corrected };
    }).sort((a, b) => a.mastery - b.mastery || b.attempts - a.attempts);
  }

  function lineRows(attempts, maxLines) {
    const rows = [];
    for (let number = 1; number <= maxLines; number++) {
      const graded = attempts.filter(item => lineNumber(item) === number && (item.correct === true || item.correct === false));
      const latest = new Map();
      graded.forEach(item => latest.set(`${item.courseSlug || ""}:${item.taskId}`, item));
      const values = [...latest.values()];
      rows.push({ number, solved: values.length, accuracy: graded.length ? Math.round(graded.filter(item => item.correct).length / graded.length * 100) : null, mastery: values.length ? Math.round(values.filter(item => item.correct).length / values.length * 100) : 0 });
    }
    return rows;
  }

  function learningStages(exam, lines) {
    const definitions = exam === "oge" ? [
      ["Практические задания", 1, 5], ["Алгебра", 6, 14], ["Геометрия", 15, 19], ["Вторая часть: алгебра", 20, 22], ["Вторая часть: геометрия", 23, 25]
    ] : exam === "ege-base" ? [
      ["Практические расчёты", 1, 6], ["Графики и геометрия", 7, 13], ["Алгебра", 14, 18], ["Повышенный уровень", 19, 21]
    ] : [
      ["Геометрия и вероятность", 1, 6], ["Алгебра и функции", 7, 12], ["Вторая часть", 13, 16], ["Сложные задачи", 17, 20]
    ];
    let priorComplete = true;
    return definitions.map(([title, from, to], index) => {
      const rows = lines.filter(item => item.number >= from && item.number <= to);
      const attempted = rows.filter(item => item.solved > 0);
      const mastery = attempted.length ? Math.round(attempted.reduce((sum, item) => sum + item.mastery, 0) / attempted.length) : 0;
      const coverage = Math.round(attempted.length / rows.length * 100);
      let status = !attempted.length ? (index === 0 || priorComplete ? "available" : "locked") : coverage === 100 && mastery >= 85 ? "mastered" : coverage >= 80 && mastery >= 70 ? "completed" : "in_progress";
      if (status === "locked" && attempted.length) status = "in_progress";
      priorComplete = ["completed", "mastered"].includes(status);
      return { title, from, to, mastery, coverage, status };
    });
  }

  function xpTransactions(attempts, assignments, diagnostics, studentId, now, daily, quest) {
    const items = [];
    const add = (id, amount, reason, type, at) => items.push({ id, amount, reason, entityType: type, createdAt: dateValue(at).toISOString() });
    const byTask = new Map();
    attempts.forEach(item => {
      const id = `${item.courseSlug || "course"}:${item.taskId}`;
      if (!byTask.has(id)) byTask.set(id, []);
      byTask.get(id).push(item);
    });
    for (const [id, rows] of byTask) {
      const first = rows[0];
      add(`task:${id}:effort`, 2, "Первая попытка", "task", first.timestamp);
      const firstCorrect = rows.find(item => item.correct === true);
      if (firstCorrect) {
        const hard = lineNumber(firstCorrect) >= (String(firstCorrect.courseSlug || "").startsWith("ege-") ? 13 : 20);
        add(`task:${id}:correct`, hard ? 10 : 3, hard ? "Сложное задание решено" : "Верный ответ", "task", firstCorrect.timestamp);
        if (rows.some(item => item.correct === false && dateValue(item.timestamp) < dateValue(firstCorrect.timestamp))) add(`task:${id}:correction`, 5, "Ошибка исправлена", "correction", firstCorrect.timestamp);
      }
    }
    assignments.forEach(work => {
      const submission = work.submissions?.[studentId];
      const review = work.reviews?.[studentId];
      if (!submission) return;
      const base = work.workType === "mock" ? 60 : 30;
      add(`homework:${work.id}:submitted`, base, work.workType === "mock" ? "Пробная работа завершена" : "Домашняя работа выполнена", work.workType === "mock" ? "mock" : "homework", submission.submittedAt || work.updatedAt);
      if (work.dueDate && dateKey(submission.submittedAt) <= work.dueDate) add(`homework:${work.id}:ontime`, 10, "Работа сдана вовремя", "homework", submission.submittedAt);
      if (review && Number(review.maxPoints) > 0 && Number(review.points) / Number(review.maxPoints) >= .8) add(`homework:${work.id}:quality`, 10, "Высокий результат за работу", "homework", review.checkedAt || submission.submittedAt);
    });
    uniqueBy((diagnostics || []).filter(item => item.userId === studentId), item => item.sessionId || item.id).forEach(item => add(`diagnostic:${item.sessionId || item.id}`, 50, "Диагностика завершена", "diagnostic", item.timestamp));
    if (daily?.completed) add(`daily:${daily.date}`, 10, "Задача дня", "daily", daily.completedAt || now);
    if (quest?.complete) add(`quest:${quest.week}`, 300, "Квест недели", "quest", quest.completedAt || now);
    return uniqueBy(items, item => item.id).sort((a, b) => dateValue(b.createdAt) - dateValue(a.createdAt));
  }

  function streakFor(attempts, assignments, studentId, now) {
    const activity = [
      ...attempts.map(item => item.timestamp),
      ...assignments.map(work => work.submissions?.[studentId]?.submittedAt).filter(Boolean)
    ];
    const weeks = [...new Set(activity.map(weekKey))].sort().reverse();
    if (!weeks.length) return { current: 0, best: 0, lastCompletedDate: "" };
    const weekNumbers = new Set(weeks.map(key => Math.floor(weekStart(key).getTime() / (7 * DAY))));
    const currentWeek = Math.floor(weekStart(now).getTime() / (7 * DAY));
    let cursor = weekNumbers.has(currentWeek) ? currentWeek : weekNumbers.has(currentWeek - 1) ? currentWeek - 1 : null;
    let current = 0;
    while (cursor !== null && weekNumbers.has(cursor)) { current++; cursor--; }
    let best = 0, run = 0, previous = null;
    [...weekNumbers].sort((a, b) => a - b).forEach(value => { run = previous !== null && value === previous + 1 ? run + 1 : 1; best = Math.max(best, run); previous = value; });
    return { current, best, lastCompletedDate: activity.sort().at(-1) || "" };
  }

  function predictionFor(assignments, attempts, studentId, exam) {
    const config = EXAMS[exam];
    const mocks = assignments.filter(work => work.workType === "mock" && work.reviews?.[studentId] && Number(work.reviews[studentId].maxPoints) > 0)
      .map(work => ({ date: work.reviews[studentId].checkedAt || work.submissions?.[studentId]?.submittedAt, ratio: Number(work.reviews[studentId].points) / Number(work.reviews[studentId].maxPoints), points: Number(work.reviews[studentId].points), maxPoints: Number(work.reviews[studentId].maxPoints) }))
      .sort((a, b) => dateValue(b.date) - dateValue(a.date));
    if (mocks.length) {
      const recent = mocks.slice(0, 3);
      const weights = recent.map((_, index) => recent.length - index);
      const average = recent.reduce((sum, row, index) => sum + row.ratio * weights[index], 0) / weights.reduce((a, b) => a + b, 0);
      const spread = recent.length > 1 ? Math.max(...recent.map(row => row.ratio)) - Math.min(...recent.map(row => row.ratio)) : 0;
      return { score: Math.round(clamp(average - spread * .08, 0, 1) * config.maxScore), maxScore: config.maxScore, confidence: recent.length >= 3 ? "high" : "medium", source: `${recent.length} последних пробных работ`, mocks };
    }
    const graded = attempts.filter(item => item.correct === true || item.correct === false);
    if (graded.length < 20) return { score: null, maxScore: config.maxScore, confidence: "insufficient", source: "Нужно минимум 20 проверенных решений или пробник", mocks: [] };
    const recent = graded.slice(-50);
    const accuracy = recent.filter(item => item.correct).length / recent.length;
    const halves = [recent.slice(0, Math.ceil(recent.length / 2)), recent.slice(Math.ceil(recent.length / 2))];
    const halfAccuracy = halves.map(rows => rows.length ? rows.filter(item => item.correct).length / rows.length : accuracy);
    const stability = Math.abs(halfAccuracy[0] - halfAccuracy[1]);
    return { score: Math.round(clamp(accuracy - stability * .06, 0, 1) * config.maxScore), maxScore: config.maxScore, confidence: graded.length >= 50 ? "medium" : "low", source: `${recent.length} последних проверенных решений`, mocks: [] };
  }

  function weeklyQuest(attempts, now) {
    const week = weekKey(now);
    const rows = attempts.filter(item => weekKey(item.timestamp) === week && (item.correct === true || item.correct === false));
    const geometry = rows.filter(item => /геометр|треуг|окруж|площад|угол|четыр/i.test(topicName(item)) || (lineNumber(item) >= 15 && lineNumber(item) <= 19));
    const correct = geometry.filter(item => item.correct).length;
    const accuracy = geometry.length ? Math.round(correct / geometry.length * 100) : 0;
    return { week, title: "Геометрический рывок", solved: geometry.length, target: 20, accuracy, accuracyTarget: 80, complete: geometry.length >= 20 && accuracy >= 80, completedAt: geometry.sort((a, b) => dateValue(b.timestamp) - dateValue(a.timestamp))[0]?.timestamp || "" };
  }

  function dailyChallenge(tasks, attempts, studentId, exam, now) {
    const date = dateKey(now);
    const candidates = (tasks || []).filter(task => isExamCourse(task.courseSlug, exam) && String(task.answer ?? "").trim() && !task.manual);
    if (!candidates.length) return { date, task: null, completed: false };
    const seed = [...`${studentId}:${date}`].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 17);
    const task = candidates[seed % candidates.length];
    const done = attempts.find(item => String(item.taskId) === String(task.id) && dateKey(item.timestamp) === date && item.correct === true);
    return { date, task, completed: Boolean(done), completedAt: done?.timestamp || "" };
  }

  function achievementsFor(model) {
    const graded = model.attempts.filter(item => item.correct === true || item.correct === false);
    let longest = 0, run = 0;
    graded.forEach(item => { run = item.correct ? run + 1 : 0; longest = Math.max(longest, run); });
    const definitions = [
      { id: "first-correct", title: "Первый результат", note: "Решить первое задание", value: graded.filter(item => item.correct).length, target: 1 },
      { id: "accuracy-run", title: "Без ошибок", note: "20 верных ответов подряд", value: longest, target: 20, rare: true },
      { id: "homework-five", title: "Рабочий ритм", note: "Выполнить 5 домашних работ", value: model.completedHomework, target: 5 },
      { id: "corrections", title: "Работа над ошибками", note: "Исправить 10 ошибок", value: model.corrected, target: 10 },
      { id: "streak-four", title: "Железная дисциплина", note: "Учиться 4 недели подряд", value: model.streak.current, target: 4, rare: true },
      { id: "mastery", title: "Тема освоена", note: "Освоить тему минимум на 85%", value: model.topics.some(item => item.mastery >= 85) ? 1 : 0, target: 1 }
    ];
    return definitions.map(item => ({ ...item, progress: clamp(Math.round(item.value / item.target * 100), 0, 100), unlocked: item.value >= item.target }));
  }

  function taskCatalog(source) {
    if (Array.isArray(source.tasks)) return source.tasks;
    return Object.entries(source.tasksByCourse || {}).flatMap(([courseSlug, tasks]) => (tasks || []).map(task => ({ ...task, courseSlug })));
  }

  function buildModel(source, studentId, preferences = {}, now = new Date()) {
    const allAttempts = (source.attempts || []).filter(item => item.userId === studentId);
    const prefs = normalizePreferences(preferences, allAttempts, inferredExam(source, studentId, allAttempts));
    const config = EXAMS[prefs.exam];
    const attempts = scopedAttempts(source, studentId, prefs.exam);
    const assignments = assignmentsFor(source, studentId, prefs.exam);
    const diagnostics = (source.diagnostics || []).filter(item => item.userId === studentId);
    const tasks = taskCatalog(source).filter(task => isExamCourse(task.courseSlug, prefs.exam));
    const lines = lineRows(attempts, config.lines);
    const topics = topicMastery(attempts);
    const quest = weeklyQuest(attempts, now);
    const daily = dailyChallenge(tasks, attempts, studentId, prefs.exam, now);
    const transactions = xpTransactions(attempts, assignments, diagnostics, studentId, now, daily, quest);
    const totalXP = transactions.reduce((sum, item) => sum + item.amount, 0);
    const level = levelForXP(totalXP);
    const latest = new Map();
    attempts.filter(item => item.correct === true || item.correct === false).forEach(item => latest.set(`${item.courseSlug}:${item.taskId}`, item));
    const unique = [...latest.values()];
    const correct = unique.filter(item => item.correct).length;
    const completedHomework = assignments.filter(work => work.submissions?.[studentId]).length;
    const corrected = topics.reduce((sum, item) => sum + item.corrected, 0);
    const streak = streakFor(attempts, assignments, studentId, now);
    const prediction = predictionFor(assignments, attempts, studentId, prefs.exam);
    const programProgress = Math.round(lines.filter(item => item.solved > 0).reduce((sum, item) => sum + Math.min(1, item.solved / 3) * (item.mastery / 100), 0) / config.lines * 100);
    const stages = learningStages(prefs.exam, lines);
    const examDate = prefs.examDate ? dateValue(`${prefs.examDate}T12:00:00`) : null;
    const daysToExam = examDate && examDate > now ? Math.ceil((examDate - now) / DAY) : null;
    const weakTopics = topics.filter(item => item.attempts >= 2 && item.mastery < 60).slice(0, 5);
    const strongTopics = [...topics].filter(item => item.attempts >= 2 && item.mastery >= 80).sort((a, b) => b.mastery - a.mastery).slice(0, 5);
    const suggestedLines = lines.filter(item => item.solved && item.mastery < 70).sort((a, b) => a.mastery - b.mastery).slice(0, 4);
    const nextHomework = assignments.filter(work => !work.submissions?.[studentId] && work.status !== "archived").sort((a, b) => String(a.dueDate || "9999-12-31").localeCompare(String(b.dueDate || "9999-12-31")))[0];
    const wrong = [...attempts].reverse().find(item => item.correct === false && !attempts.some(later => later.taskId === item.taskId && later.correct === true && dateValue(later.timestamp) > dateValue(item.timestamp)));
    const plan = [];
    if (nextHomework) plan.push({ type: "homework", title: nextHomework.title || "Домашняя работа", note: nextHomework.dueDate ? `Срок до ${nextHomework.dueDate.split("-").reverse().join(".")}` : "Текущее назначение", assignmentId: nextHomework.id });
    if (wrong) plan.push({ type: "task", title: `Исправить ошибку: №${lineNumber(wrong) || "?"}`, note: topicName(wrong), courseSlug: wrong.courseSlug, taskId: wrong.taskId });
    if (weakTopics[0]) {
      const sample = [...attempts].reverse().find(item => topicName(item) === weakTopics[0].topic);
      if (sample) plan.push({ type: "task", title: `Повторить: ${weakTopics[0].topic}`, note: `${weakTopics[0].mastery}% освоения`, courseSlug: sample.courseSlug, taskId: sample.taskId });
    }
    if (daily.task && !daily.completed) plan.push({ type: "task", title: "Задача дня", note: "+10 XP за верный ответ", courseSlug: daily.task.courseSlug, taskId: daily.task.id });
    const model = {
      studentId, preferences: prefs, config, attempts, assignments, diagnostics, topics, weakTopics, strongTopics, lines, stages,
      programProgress, solved: unique.length, correct, accuracy: unique.length ? Math.round(correct / unique.length * 100) : null,
      completedHomework, corrected, streak, prediction, quest, daily, transactions, level, totalXP, daysToExam,
      goalGap: prefs.goal && prediction.score !== null ? Math.max(0, prefs.goal - prediction.score) : null,
      suggestedLines, plan: plan.slice(0, 4)
    };
    model.achievements = achievementsFor(model);
    return model;
  }

  function browserSource(auth) {
    const students = auth.students?.() || [];
    return {
      students,
      groups: auth.groups?.() || [],
      assignments: auth.homeworkAssignments?.() || [],
      attempts: students.flatMap(student => auth.attemptsFor?.(student.id) || []),
      diagnostics: students.flatMap(student => auth.diagnosticsFor?.(student.id) || []),
      tasksByCourse: typeof window !== "undefined" ? window.OGE_TASKS || {} : {}
    };
  }

  function preferenceKey(studentId) { return `tochka-progress-profile-${studentId}`; }
  function readPreferences(studentId) {
    if (typeof window === "undefined" || !window.TochkaAuth) return {};
    try { return JSON.parse(window.TochkaAuth.storage.getItem(preferenceKey(studentId)) || "{}"); } catch (_) { return {}; }
  }
  function model(studentId, options = {}) {
    if (typeof window === "undefined" || !window.TochkaAuth) return null;
    const auth = window.TochkaAuth;
    const prefs = { ...readPreferences(studentId), ...(options.exam ? { exam: options.exam === "ege" ? "ege-profile" : options.exam } : {}) };
    return buildModel(browserSource(auth), studentId, prefs, options.now || new Date());
  }
  async function savePreferences(studentId, patch) {
    if (typeof window === "undefined" || !window.TochkaAuth) return;
    const auth = window.TochkaAuth;
    const next = normalizePreferences({ ...readPreferences(studentId), ...patch }, auth.attemptsFor?.(studentId) || []);
    auth.storage.setItem(preferenceKey(studentId), JSON.stringify(next));
    return next;
  }

  return { EXAMS, levelForXP, topicMastery, predictionFor, streakFor, weeklyQuest, inferredExam, buildModel, model, readPreferences, savePreferences, preferenceKey };
});
