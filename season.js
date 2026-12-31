(function () {
  const localStorage = window.TochkaAuth?.storage || globalThis.localStorage;
  const OFFSET = 5 * 60 * 60 * 1000;
  const DAY = 86400000;
  const SETTINGS_KEY = "tochka-seasons-v1";
  const NAMES_KEY = "tochka-season-names-v1";
  const MULTIPLICATION_KEY = "tochka-multiplication-results-v1";
  const levels = [
    { xp: 0, name: "Участник", icon: "flag" },
    { xp: 100, name: "Первый успех", icon: "sparkles" },
    { xp: 250, name: "Хороший темп", icon: "zap" },
    { xp: 500, name: "Уверенный ход", icon: "shield-check" },
    { xp: 800, name: "Высокий уровень", icon: "medal" },
    { xp: 1200, name: "Мастер сезона", icon: "crown" }
  ];
  const dateKey = value => new Date(new Date(value).getTime() + OFFSET).toISOString().slice(0, 10);
  const monthKey = (value = new Date()) => dateKey(value).slice(0, 7);
  const dayStart = day => Date.parse(`${day}T00:00:00+05:00`);
  function monthEnd(month) {
    const [year, number] = month.split("-").map(Number);
    return Date.UTC(year, number, 1) - OFFSET - 1;
  }
  function weekKey(day) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return date.toISOString().slice(0, 10);
  }
  function read(key) {
    try { const value = JSON.parse(localStorage.getItem(key)); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
    catch (_) { return {}; }
  }
  function multiplicationResults() {
    try {
      const value = JSON.parse(localStorage.getItem(MULTIPLICATION_KEY) || "[]");
      return Array.isArray(value) ? value : [];
    } catch (_) { return []; }
  }
  function tasksFor(assignment) {
    const ids = [...new Set((assignment.taskIds || []).map(String))];
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem("tochka-custom-tasks")) || []; } catch (_) {}
    const courseId = window.OGE_COURSES?.find(course => course.slug === assignment.courseSlug)?.id;
    const course = (window.OGE_TASKS?.[assignment.courseSlug] || []).concat(custom.filter(task => String(task.course_id) === String(courseId)));
    return ids.map(id => course.find(task => String(task.id) === id));
  }
  function eligible(tasks) {
    return tasks.length > 0 && tasks.every(task => task && Number(task.oge_number || task.ogeNumber || task.number) > 0 && Number(task.oge_number || task.ogeNumber || task.number) < 20 && String(task.answer ?? "").trim() && task.auto_check !== false);
  }
  function prepare(assignment, mode, groups, now = new Date()) {
    if (!["main", "challenge", "graded", "mock"].includes(mode)) return null;
    const reviewed = ["graded", "mock"].includes(mode);
    if (mode === "mock" && assignment.workType !== "mock") throw new Error("Режим пробника доступен только для пробной работы.");
    if (mode === "graded" && assignment.workType !== "homework") throw new Error("Режим проверки доступен только для домашней работы.");
    if (!reviewed && (assignment.kind === "pdf" || !eligible(tasksFor(assignment)))) throw new Error("Автоматическая EXP доступна для заданий №1–19 с ключом проверки. Выберите начисление после проверки или «Без EXP».");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(assignment.dueDate || "") || !Number.isFinite(dayStart(assignment.dueDate)) || dateKey(dayStart(assignment.dueDate)) !== assignment.dueDate) throw new Error("Для работы сезона нужен корректный срок сдачи.");
    const dueAt = dayStart(assignment.dueDate) + DAY - 1;
    if (dueAt < now.getTime()) throw new Error("Срок работы сезона не может быть в прошлом.");
    const ids = new Set(assignment.studentIds || []);
    groups.filter(group => assignment.groupIds.includes(group.id)).forEach(group => group.studentIds.forEach(id => ids.add(id)));
    return { version: 1, mode, month: assignment.dueDate.slice(0, 7), week: weekKey(assignment.dueDate), dueAt, studentIds: [...ids] };
  }
  function scoreSubmission(assignment, studentId, attempts, now = new Date()) {
    if (!assignment.season || !assignment.season.studentIds.includes(studentId)) return null;
    if (["graded", "mock"].includes(assignment.season.mode)) return null;
    const ids = new Set(assignment.taskIds.map(String));
    const valid = attempts.filter(item => item.userId === studentId && item.assignmentId === assignment.id && item.courseSlug === assignment.courseSlug && ids.has(String(item.taskId)) && (!item.teacherPreview || window.TochkaAuth?.previewInfo?.()) && item.status !== "photo_missing" && typeof item.correct === "boolean" && Date.parse(item.timestamp) >= Date.parse(assignment.createdAt) && Date.parse(item.timestamp) <= now.getTime());
    if (new Set(valid.map(item => String(item.taskId))).size !== ids.size) throw new Error("Сначала проверьте ответ к каждому заданию.");
    const correct = new Set(valid.filter(item => item.correct).map(item => String(item.taskId))).size;
    return { version: 1, correct, total: ids.size, earnedAt: now.toISOString() };
  }
  function buildModel({ assignments, students, groups = [], multiplication = [] }, month = monthKey(), now = new Date(), groupId = "") {
    const end = monthEnd(month);
    const cutoff = Math.min(now.getTime(), end);
    const definitions = assignments.filter(item => item.season?.version === 1 && item.season.month === month);
    const members = groupId ? new Set(groups.find(group => group.id === groupId)?.studentIds || []) : null;
    const rows = students.filter(student => !members || members.has(student.id)).map(student => {
      const assigned = definitions.filter(item => item.season.studentIds.includes(student.id));
      const work = assigned.flatMap(assignment => {
        const reward = assignment.submissions?.[student.id]?.season;
        if (!reward || !Number.isInteger(reward.correct) || !Number.isInteger(reward.total) || reward.total <= 0 || reward.correct < 0 || reward.correct > reward.total || !Number.isFinite(Date.parse(reward.earnedAt)) || Date.parse(reward.earnedAt) > cutoff) return [];
        const ratio = reward.correct / reward.total;
        const main = assignment.season.mode === "main";
        const challenge = assignment.season.mode === "challenge";
        const base = Math.floor((challenge ? 50 : 100) * ratio);
        const onTime = main && ratio >= .8 && Date.parse(reward.earnedAt) <= assignment.season.dueAt ? 20 : 0;
        return [{ assignment, ...reward, ratio, base, onTime, points: base + onTime, counted: false }];
      });
      const weeks = [...new Set(assigned.map(item => item.season.week))].sort();
      const events = [];
      work.filter(item => ["graded", "mock"].includes(item.assignment.season.mode)).forEach(item => {
        item.counted = true;
        events.push({ id: item.assignment.id, title: item.assignment.title, points: item.base, bonus: 0, at: item.earnedAt, kind: item.assignment.season.mode });
      });
      multiplication.filter(item => item.userId === student.id && item.xp > 0 && Number(item.finishedAt) <= cutoff && monthKey(item.finishedAt) === month).forEach(item => {
        events.push({ id: item.id, title: "Таблица умножения · 20 примеров", points: item.xp, bonus: 0, at: new Date(item.finishedAt).toISOString(), kind: "multiplication", durationMs: item.durationMs });
      });
      const weekly = weeks.map(week => {
        const weekEnd = Math.min(dayStart(week) + 7 * DAY - 1, end);
        const weekWorks = work.filter(item => item.assignment.season.week === week);
        const main = weekWorks.filter(item => item.assignment.season.mode === "main").sort((a, b) => b.points - a.points || Date.parse(a.earnedAt) - Date.parse(b.earnedAt) || a.assignment.id.localeCompare(b.assignment.id));
        const unlocked = main.some(item => item.ratio >= .8);
        const challenge = unlocked ? weekWorks.filter(item => item.assignment.season.mode === "challenge").sort((a, b) => b.points - a.points || Date.parse(a.earnedAt) - Date.parse(b.earnedAt) || a.assignment.id.localeCompare(b.assignment.id)).slice(0, 1) : [];
        [...main.slice(0, 2), ...challenge].forEach(item => {
          item.counted = true;
          events.push({ id: item.assignment.id, title: item.assignment.title, points: item.base, bonus: item.onTime, at: item.earnedAt, kind: item.assignment.season.mode });
        });
        const required = assigned.filter(item => item.season.week === week && item.season.mode === "main" && (!item.season.cancelledAt || Date.parse(item.season.cancelledAt) > weekEnd));
        const completed = required.filter(item => main.some(result => result.assignment.id === item.id && result.ratio >= .8 && Date.parse(result.earnedAt) <= weekEnd)).length;
        const regularity = cutoff >= weekEnd && required.length > 0 && completed === required.length ? 30 : 0;
        if (regularity) events.push({ id: `week-${week}`, title: "Учебная неделя завершена", points: 30, bonus: 0, at: new Date(weekEnd).toISOString(), kind: "regularity" });
        return { week, weekEnd, required: required.length, completed, regularity, unlocked };
      });
      const mainPoints = events.filter(item => item.kind === "main").reduce((sum, item) => sum + item.points, 0);
      const timelyPoints = events.reduce((sum, item) => sum + item.bonus, 0);
      const challengePoints = events.filter(item => item.kind === "challenge").reduce((sum, item) => sum + item.points, 0);
      const gradedPoints = events.filter(item => item.kind === "graded").reduce((sum, item) => sum + item.points, 0);
      const mockPoints = events.filter(item => item.kind === "mock").reduce((sum, item) => sum + item.points, 0);
      const regularityPoints = weekly.reduce((sum, item) => sum + item.regularity, 0);
      const multiplicationPoints = events.filter(item => item.kind === "multiplication").reduce((sum, item) => sum + item.points, 0);
      const xp = mainPoints + timelyPoints + challengePoints + gradedPoints + mockPoints + regularityPoints + multiplicationPoints;
      const lastEarned = events.filter(item => item.points + item.bonus > 0).reduce((last, item) => Math.max(last, Date.parse(item.at)), 0);
      return { student, work, assigned, weekly, events: events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), mainPoints, timelyPoints, challengePoints, gradedPoints, mockPoints, regularityPoints, multiplicationPoints, xp, lastEarned, level: [...levels].reverse().find(level => xp >= level.xp), next: levels.find(level => xp < level.xp) };
    }).sort((a, b) => b.xp - a.xp || b.timelyPoints - a.timelyPoints || a.lastEarned - b.lastEarned || a.student.id.localeCompare(b.student.id));
    rows.forEach((row, index) => { row.rank = row.xp > 0 ? index + 1 : null; });
    return { month, end, closed: now.getTime() > end, rows, leaders: rows.filter(row => row.xp > 0).slice(0, 3) };
  }
  function source() {
    const auth = window.TochkaAuth;
    return { assignments: auth.homeworkAssignments(), students: auth.students(), groups: auth.groups(), multiplication: multiplicationResults() };
  }
  const model = (month, groupId) => buildModel(source(), month || monthKey(), new Date(), groupId);
  function blockedReason(assignment, studentId) {
    if (!assignment?.season) return "";
    if (assignment.season.month > monthKey()) return "Сезон этой работы ещё не начался.";
    if (assignment.season.month < monthKey()) return "";
    if (assignment.season.mode === "challenge" && !model(assignment.season.month).rows.find(row => row.student.id === studentId)?.weekly.find(week => week.week === assignment.season.week)?.unlocked) return "Сначала выполните основное ДЗ этой недели минимум на 80%.";
    return "";
  }
  const canStart = (assignment, studentId) => !blockedReason(assignment, studentId);
  function nickname(studentId) {
    const names = read(NAMES_KEY);
    if (names[studentId]) return names[studentId];
    const used = new Set(Object.values(names).map(name => String(name).toLowerCase()));
    let number = 1;
    while (used.has(`участник ${String(number).padStart(3, "0")}`)) number++;
    names[studentId] = `Участник ${String(number).padStart(3, "0")}`;
    localStorage.setItem(NAMES_KEY, JSON.stringify(names));
    return names[studentId];
  }
  function saveNickname(value) {
    const user = window.TochkaAuth.currentUser();
    if (user?.role !== "student") throw new Error("Имя меняется в кабинете ученика.");
    const name = String(value || "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 24) throw new Error("Имя должно содержать от 2 до 24 символов.");
    const names = read(NAMES_KEY);
    if (Object.entries(names).some(([id, other]) => id !== user.id && other.toLowerCase() === name.toLowerCase())) throw new Error("Это имя уже занято.");
    names[user.id] = name;
    localStorage.setItem(NAMES_KEY, JSON.stringify(names));
  }
  const prizes = month => read(SETTINGS_KEY)[month]?.prizes || ["Приз пока не назначен", "Приз пока не назначен", "Приз пока не назначен"];
  function months() {
    const current = monthKey();
    return [...new Set([current, monthKey(monthEnd(current) + 1), ...Object.keys(read(SETTINGS_KEY)), ...window.TochkaAuth.homeworkAssignments().map(item => item.season?.month).filter(Boolean)])].filter(key => /^\d{4}-(0[1-9]|1[0-2])$/.test(key)).sort().reverse();
  }
  function savePrizes(month, values) {
    if (window.TochkaAuth.currentUser()?.role !== "teacher") throw new Error("Призы назначает преподаватель.");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Некорректный месяц.");
    if (values.length !== 3 || values.some(value => !String(value).trim() || String(value).length > 100)) throw new Error("Укажите три приза, до 100 символов каждый.");
    const settings = read(SETTINGS_KEY);
    settings[month] = { prizes: values.map(value => String(value).trim()) };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }
  window.TochkaSeason = { levels, dateKey, monthKey, monthEnd, weekKey, eligible, prepare, scoreSubmission, buildModel, model, source, canStart, blockedReason, nickname, saveNickname, months, prizes, savePrizes };
  window.TochkaRemote?.connectSeason(window.TochkaSeason, window.TochkaAuth);
})();
