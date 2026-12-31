(function () {
  "use strict";
  const auth = window.TochkaAuth;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
  const percent = (value, total) => total > 0 ? Math.round(value / total * 100) : null;
  const pct = value => value === null ? "Нет данных" : `${value}%`;
  const time = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
  const date = value => time(value) ? new Date(value).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" }) : "Нет данных";
  const examOf = slug => String(slug || "").startsWith("ege-") ? "ege" : "oge";
  const examName = exam => exam === "ege" ? "ЕГЭ" : "ОГЭ";
  const validScore = row => Number.isFinite(Number(row?.points)) && Number.isFinite(Number(row?.maxPoints)) && Number(row.maxPoints) > 0 && Number(row.points) >= 0 && Number(row.points) <= Number(row.maxPoints);
  const isMock = work => work.workType === "mock" || (!work.workType && work.courseSlug === "oge-past-variants");
  const filters = { exam: "oge", view: "overview", groupId: "", studentId: "", period: "all", query: "", sort: "attention" };
  try { Object.assign(filters, JSON.parse(sessionStorage.getItem("tochka-teacher-statistics-v3") || "{}")); } catch (_) {}
  let visibleModel = null, pageSize = 20;
  const saveView = () => { try { sessionStorage.setItem("tochka-teacher-statistics-v3", JSON.stringify(filters)); } catch (_) {} };

  function recipients(work, groups) {
    if (work.season?.studentIds) return work.season.studentIds;
    const ids = new Set(work.studentIds || []);
    groups.filter(group => (work.groupIds || []).includes(group.id)).forEach(group => (group.studentIds || []).forEach(id => ids.add(id)));
    Object.keys(work.submissions || {}).forEach(id => ids.add(id));
    Object.keys(work.reviews || {}).forEach(id => ids.add(id));
    return [...ids];
  }
  function since(period, now) {
    if (period === "all") return 0;
    const start = new Date(now); start.setDate(start.getDate() - Number(period) + 1); start.setHours(0, 0, 0, 0); return start.getTime();
  }
  const inPeriod = (value, start, now) => { const parsed = time(value); return parsed > 0 && parsed >= start && parsed <= now.getTime(); };
  function latestTasks(attempts) {
    const map = new Map();
    attempts.forEach(attempt => {
      if (attempt.correct !== true && attempt.correct !== false) return;
      const key = `${attempt.userId}:${attempt.courseSlug}:${attempt.assignmentId || "practice"}:${attempt.taskId}`;
      if (!map.has(key)) map.set(key, { attempt, checks: 0 });
      map.get(key).checks += 1;
    });
    return [...map.values()];
  }
  function attemptSummary(latest, attempts) {
    return {
      firstTry: latest.filter(item => item.attempt.correct === true && item.checks === 1).length,
      retry: latest.filter(item => item.attempt.correct === true && item.checks > 1).length,
      wrong: latest.filter(item => item.attempt.correct === false).length,
      wrongAttempts: attempts.filter(item => item.correct === false).length
    };
  }
  function latestOutcome(item) {
    if (item.attempt.correct === false) return { key: "wrong", label: `Ошибка · попытка ${item.checks} из 3` };
    if (item.checks > 1) return { key: "retry", label: `Верно со ${item.checks}-й попытки` };
    return { key: "correct", label: "Верно с первой попытки" };
  }
  function lessonDates(event, start, finish) {
    const dates = [], cursor = new Date(`${event.date}T12:00:00`), recurring = event.repeatType === "regular" || event.recurrence;
    const until = event.recurrence?.until || event.repeatUntil;
    const end = recurring && until ? Math.min(finish, Date.parse(`${until}T23:59:59`)) : recurring ? finish : Math.min(finish, cursor.getTime());
    for (let guard = 0; guard < 600 && cursor.getTime() <= end; guard += 1) {
      const key = cursor.toISOString().slice(0, 10), occurs = window.TochkaSchedule?.occurs ? window.TochkaSchedule.occurs(event, key) : (key === event.date || (event.repeatType === "regular" && (cursor.getTime() - Date.parse(`${event.date}T12:00:00`)) % (7 * 86400000) === 0));
      if (cursor.getTime() >= start && occurs) dates.push(key);
      if (!recurring) break;
      cursor.setDate(cursor.getDate() + 1);
    }
    return dates;
  }
  function attendance(events, studentId, groups, start, now, exam) {
    const groupIds = new Set(groups.filter(group => (group.studentIds || []).includes(studentId)).map(group => group.id));
    const rows = events.filter(event => (event.studentId === studentId || event.studentId === "all" || groupIds.has(event.groupId)) && examOf(event.course) === exam)
      .flatMap(event => lessonDates(event, start, now.getTime()).map(day => {
        const marked = event.attendance?.[day], personal = marked && typeof marked === "object" ? marked[studentId] : marked;
        return { event, day, status: event.statusByDate?.[day] === "cancelled" ? "cancelled" : personal || "unmarked" };
      }));
    const count = status => rows.filter(row => row.status === status).length;
    const attended = count("attended"), missed = count("missed");
    return { rows, total: rows.length, attended, missed, cancelled: count("cancelled"), rescheduled: count("rescheduled"), unmarked: count("unmarked"), rate: percent(attended, attended + missed) };
  }
  function topicRows(attempts) {
    const map = new Map();
    attempts.filter(row => (row.correct === true || row.correct === false) && time(row.timestamp)).forEach(row => {
      const key = row.topic || `Задание №${row.ogeNumber || "?"}`, item = map.get(key) || { label: key, correct: 0, total: 0, last: 0 };
      item.total++; if (row.correct) item.correct++; item.last = Math.max(item.last, time(row.timestamp)); map.set(key, item);
    });
    return [...map.values()].map(item => ({ ...item, accuracy: percent(item.correct, item.total) }))
      .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);
  }
  function numberRows(attempts) {
    const map = new Map();
    attempts.filter(row => Number(row.ogeNumber) > 0).forEach(row => {
      const slug = row.courseSlug || "oge", key = `${slug}:${row.ogeNumber}`, item = map.get(key) || { courseSlug: slug, number: Number(row.ogeNumber), correct: 0, wrong: 0, manual: 0, total: 0, last: 0 };
      if (row.correct === true) item.correct++; else if (row.correct === false) item.wrong++; else item.manual++;
      item.total++; item.last = Math.max(item.last, time(row.timestamp)); map.set(key, item);
    });
    return [...map.values()].map(item => ({ ...item, accuracy: percent(item.correct, item.correct + item.wrong) }))
      .sort((a, b) => a.courseSlug.localeCompare(b.courseSlug) || a.number - b.number);
  }
  function trend(attempts, reviews, start, now) {
    const span = start ? Math.ceil((now.getTime() - start) / 86400000) : 180, daily = span <= 31, map = new Map();
    const key = value => daily ? new Date(value).toISOString().slice(0, 10) : new Date(value).toISOString().slice(0, 7);
    attempts.filter(row => (row.correct === true || row.correct === false) && time(row.timestamp)).forEach(row => {
      const k = key(row.timestamp), item = map.get(k) || { key: k, correct: 0, total: 0, points: 0, max: 0 };
      item.total++; if (row.correct) item.correct++; map.set(k, item);
    });
    reviews.filter(row => time(row.checkedAt)).forEach(row => { const k = key(row.checkedAt), item = map.get(k) || { key: k, correct: 0, total: 0, points: 0, max: 0 }; item.points += Number(row.points); item.max += Number(row.maxPoints); map.set(k, item); });
    return [...map.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(-12).map(item => ({
      ...item,
      value: item.total ? percent(item.correct, item.total) : percent(item.points, item.max),
      label: daily ? new Date(`${item.key}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : new Date(`${item.key}-01T12:00:00`).toLocaleDateString("ru-RU", { month: "short" })
    }));
  }
  function buildModel(source, selection = {}, now = new Date()) {
    const exam = selection.exam === "ege" ? "ege" : "oge", start = since(selection.period || "all", now);
    const assignments = source.assignments.filter(work => examOf(work.courseSlug) === exam);
    const attemptHistory = source.attempts.filter(row => examOf(row.courseSlug) === exam && !row.teacherPreview && time(row.timestamp) <= now.getTime()).sort((a, b) => time(b.timestamp) - time(a.timestamp));
    const attempts = attemptHistory.filter(row => row.status !== "photo_missing" && inPeriod(row.timestamp, start, now));
    const diagnostics = exam === "oge" ? source.diagnostics.filter(row => !row.teacherPreview && inPeriod(row.timestamp, start, now)).sort((a, b) => time(b.timestamp) - time(a.timestamp)) : [];
    const group = source.groups.find(item => item.id === selection.groupId), query = String(selection.query || "").trim().toLocaleLowerCase("ru");
    const groupsFor = id => source.groups.filter(item => (item.studentIds || []).includes(id)).map(item => item.name);
    const students = source.students.filter(student => (!selection.groupId || Boolean(group?.studentIds?.includes(student.id))) && (!selection.studentId || selection.studentId === student.id) && (!query || [student.name, student.login, student.className, ...groupsFor(student.id)].join(" ").toLocaleLowerCase("ru").includes(query)));
    const rows = students.map(student => {
      const works = assignments.filter(work => recipients(work, source.groups).includes(student.id)).map(work => {
        const submission = work.submissions?.[student.id], review = work.reviews?.[student.id], deadline = work.season?.dueAt || (work.dueDate ? Date.parse(`${work.dueDate}T23:59:59`) : 0);
        return { work, submission, review, submitted: Boolean(submission), onTime: Boolean(submission && (!deadline || time(submission.submittedAt) <= deadline)), overdue: !submission && deadline > 0 && deadline < now.getTime() };
      }).filter(item => item.overdue || inPeriod(item.submission?.submittedAt || item.review?.checkedAt || item.work.createdAt, start, now));
      const homework = works.filter(item => !isMock(item.work)), mocks = works.filter(item => isMock(item.work));
      const reviews = homework.filter(item => item.review && validScore(item.review)).map(item => ({ ...item.review, assignment: item.work, studentId: student.id }));
      const practice = attempts.filter(item => item.userId === student.id), graded = practice.filter(item => item.correct === true || item.correct === false), latest = latestTasks(practice), answerSummary = attemptSummary(latest, graded);
      const points = reviews.reduce((sum, item) => sum + Number(item.points), 0), maxPoints = reviews.reduce((sum, item) => sum + Number(item.maxPoints), 0);
      const visits = attendance(source.events || [], student.id, source.groups, start, now, exam), submitted = homework.filter(item => item.submitted).length;
      const mockReviews = mocks.map(item => {
        if (item.review && validScore(item.review)) return item;
        const taskIds = new Set((item.work.taskIds || []).map(String));
        if (!taskIds.size) return null;
        const latestAttempts = new Map();
        practice.forEach(attempt => {
          const taskId = String(attempt.taskId || "");
          if (String(attempt.assignmentId || "") !== String(item.work.id) || !taskIds.has(taskId) || latestAttempts.has(taskId)) return;
          if (attempt.correct === true || attempt.correct === false) latestAttempts.set(taskId, attempt);
        });
        if (latestAttempts.size < taskIds.size) return null;
        const rows = [...latestAttempts.values()];
        const checkedAt = item.submission?.submittedAt || rows.map(attempt => attempt.timestamp).sort((a, b) => time(b) - time(a))[0] || item.work.createdAt;
        return {
          ...item,
          review: {
            points: rows.filter(attempt => attempt.correct === true).length,
            maxPoints: taskIds.size,
            checkedAt,
            comment: "Автоматическая проверка",
            automatic: true
          }
        };
      }).filter(Boolean).sort((a, b) => time(b.review.checkedAt) - time(a.review.checkedAt));
      const activity = [...practice.map(item => item.timestamp), ...works.map(item => item.submission?.submittedAt), ...visits.rows.filter(item => item.status === "attended").map(item => item.day)].filter(Boolean).sort((a, b) => time(b) - time(a))[0];
      const locked = latest.filter(item => !item.attempt.correct && item.checks >= 3).length, missed = homework.filter(item => item.overdue).length;
      const signals = [missed ? `Просрочено ДЗ: ${missed}` : "", locked ? `Закончились попытки: ${locked}` : "", visits.missed ? `Пропуски: ${visits.missed}` : ""].filter(Boolean);
      return { student, groups: groupsFor(student.id), works, homework, mocks, mockReviews, reviews, practice, attemptHistory: attemptHistory.filter(item => item.userId === student.id), graded, latest, answerSummary, points, maxPoints, result: percent(points, maxPoints), accuracy: percent(graded.filter(item => item.correct).length, graded.length), mastery: percent(latest.filter(item => item.attempt.correct).length, latest.length), assigned: homework.length, submitted, onTime: homework.filter(item => item.onTime).length, missed, completion: percent(submitted, homework.length), attendance: visits, lastMock: mockReviews[0], bestMock: [...mockReviews].sort((a, b) => percent(b.review.points, b.review.maxPoints) - percent(a.review.points, a.review.maxPoints))[0], diagnostic: diagnostics.find(item => item.userId === student.id), activity, signals, topics: topicRows(practice), numbers: numberRows(practice), trend: trend(practice, reviews, start, now) };
    });
    rows.sort((a, b) => selection.sort === "name" ? a.student.name.localeCompare(b.student.name, "ru") : selection.sort === "result" ? (b.result ?? -1) - (a.result ?? -1) : b.signals.length - a.signals.length || time(b.activity) - time(a.activity));
    const ids = new Set(students.map(item => item.id)), scoped = attempts.filter(item => ids.has(item.userId)), reviews = rows.flatMap(item => item.reviews), works = rows.flatMap(item => item.homework), visits = rows.flatMap(item => item.attendance.rows);
    const scored = scoped.filter(item => item.correct === true || item.correct === false), latest = latestTasks(scoped), answerSummary = attemptSummary(latest, scored), points = reviews.reduce((sum, item) => sum + Number(item.points), 0), maxPoints = reviews.reduce((sum, item) => sum + Number(item.maxPoints), 0), mockReviews = rows.flatMap(item => item.mockReviews);
    const visitSummary = { rows: visits, attended: visits.filter(item => item.status === "attended").length, missed: visits.filter(item => item.status === "missed").length, cancelled: visits.filter(item => item.status === "cancelled").length, rescheduled: visits.filter(item => item.status === "rescheduled").length, unmarked: visits.filter(item => item.status === "unmarked").length };
    visitSummary.rate = percent(visitSummary.attended, visitSummary.attended + visitSummary.missed);
    return { exam, start, students, rows, attempts: scoped, reviews, diagnostics: diagnostics.filter(item => ids.has(item.userId)), answerSummary, active: rows.filter(item => now.getTime() - time(item.activity) <= 7 * 86400000).length, completion: percent(works.filter(item => item.submitted).length, works.length), missed: works.filter(item => item.overdue).length, accuracy: percent(scored.filter(item => item.correct).length, scored.length), correct: scored.filter(item => item.correct).length, scored: scored.length, result: percent(points, maxPoints), points, maxPoints, solved: latest.length, mocks: mockReviews, mockResult: percent(mockReviews.reduce((sum, item) => sum + Number(item.review.points), 0), mockReviews.reduce((sum, item) => sum + Number(item.review.maxPoints), 0)), attendance: visitSummary, trend: trend(scoped, reviews, start, now), topics: topicRows(scoped), numbers: numberRows(scoped) };
  }
  function source() {
    const students = auth.students(); let events = [];
    try { events = JSON.parse(auth.storage.getItem("tochka-schedule-events-v1") || "[]"); } catch (_) {}
    return { students, groups: auth.groups(), assignments: auth.homeworkAssignments(), attempts: students.flatMap(item => auth.attemptsFor(item.id)), diagnostics: students.flatMap(item => auth.diagnosticsFor(item.id)), events };
  }
  const metric = (label, value, note = "", tone = "") => `<div class="${tone ? `is-${tone}` : ""}"><span>${esc(label)}</span><b>${esc(value)}</b><small>${esc(note)}</small></div>`;
  const attemptBadges = summary => `<div class="stat-attempt-summary"><span class="is-wrong">Ошибки: ${summary.wrongAttempts}</span><span class="is-retry">Не с первой: ${summary.retry}</span></div>`;
  function chart(points, title) {
    const rows = points.filter(item => item.value !== null);
    if (!rows.length) return `<section class="stat-chart"><h3>${esc(title)}</h3><p class="teacher-muted">Статистика появится после первых результатов.</p></section>`;
    const width = 760, height = 180, pad = 26, coords = rows.map((item, index) => ({ ...item, x: rows.length === 1 ? width / 2 : pad + index * (width - pad * 2) / (rows.length - 1), y: height - pad - item.value / 100 * (height - pad * 2) }));
    return `<section class="stat-chart"><header><h3>${esc(title)}</h3><b>${pct(rows.at(-1).value)}</b></header><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">${[0,25,50,75,100].map(value => `<line x1="${pad}" y1="${height-pad-value/100*(height-pad*2)}" x2="${width-pad}" y2="${height-pad-value/100*(height-pad*2)}"/>`).join("")}<polyline points="${coords.map(item => `${item.x},${item.y}`).join(" ")}"/>${coords.map(item => `<circle cx="${item.x}" cy="${item.y}" r="4"><title>${esc(item.label)}: ${item.value}%</title></circle>`).join("")}</svg><div>${coords.map(item => `<span>${esc(item.label)}</span>`).join("")}</div></section>`;
  }
  function renderTopics(rows) {
    return rows.length ? `<div class="stat-topic-list">${rows.slice(0, 16).map(row => `<article><div><b>${esc(row.label)}</b><small>${row.correct} из ${row.total} верно · ${row.accuracy >= 80 ? "Хорошо" : row.accuracy >= 60 ? "Нужно повторить" : "Слабая тема"}</small></div><strong>${pct(row.accuracy)}</strong><div class="teacher-number-bar"><i style="width:${row.accuracy || 0}%"></i></div></article>`).join("")}</div>` : '<p class="teacher-muted">Темы появятся после первых решений.</p>';
  }
  function renderNumbers(rows) {
    return rows.length ? `<div class="stat-number-grid">${rows.map(row => `<article><header><b>${row.courseSlug === "ege-base" ? "База " : row.courseSlug === "ege-profile" ? "Профиль " : ""}№${row.number}</b><strong>${pct(row.accuracy)}</strong></header><div class="teacher-number-bar"><i style="width:${row.accuracy || 0}%"></i></div><small>Правильно ${row.correct} · ошибок ${row.wrong} · попыток ${row.total}</small><small>Последняя: ${date(row.last)}</small></article>`).join("")}</div>` : '<p class="teacher-muted">Задания ещё не решались.</p>';
  }
  function roster(model) {
    return `<section class="teacher-stat-section"><header class="stat-section-head"><div><h3>Ученики</h3><p class="teacher-muted">Нажмите на строку для подробной статистики.</p></div><b>${model.rows.length}</b></header>${model.rows.length ? `<div class="teacher-stat-table-wrap"><table class="teacher-stat-table stat-roster"><thead><tr><th>Ученик</th><th>Группа</th><th>Экзамен</th><th>Результат</th><th>Попытки</th><th>ДЗ</th><th>Посещаемость</th><th>Пробник</th><th>Динамика</th></tr></thead><tbody>${model.rows.map(row => { const first = row.trend[0]?.value, last = row.trend.at(-1)?.value, delta = first != null && last != null && row.trend.length > 1 ? last - first : null; return `<tr data-stats-student="${esc(row.student.id)}" tabindex="0"><th><b>${esc(row.student.name)}</b><small>${date(row.activity)}</small></th><td data-label="Группа">${esc(row.groups.join(", ") || "Индивидуально")}</td><td data-label="Экзамен">${examName(model.exam)}</td><td data-label="Результат">${pct(row.result)}</td><td data-label="Попытки">${attemptBadges(row.answerSummary)}</td><td data-label="ДЗ">${pct(row.completion)}</td><td data-label="Посещаемость">${pct(row.attendance.rate)}</td><td data-label="Пробник">${row.lastMock ? `${row.lastMock.review.points}/${row.lastMock.review.maxPoints}` : "Нет данных"}</td><td data-label="Динамика">${delta === null ? "Нет данных" : `${delta >= 0 ? "↑ +" : "↓ "}${delta}%`}</td></tr>`; }).join("")}</tbody></table></div>` : '<div class="teacher-empty"><b>По выбранным условиям данных нет</b><span>Статистика появится после действий учеников.</span></div>'}</section>`;
  }
  function homework(row) {
    return `<section class="teacher-stat-section"><h3>Домашние задания</h3><div class="stat-inline-metrics">${metric("Назначено", row.assigned)}${metric("Сдано", row.submitted)}${metric("Вовремя", row.onTime)}${metric("Просрочено", row.missed)}${metric("Результат", pct(row.result))}</div>${row.homework.length ? `<div class="teacher-stat-table-wrap"><table class="teacher-stat-table"><thead><tr><th>Дата</th><th>Домашняя работа</th><th>Выполнение</th><th>Результат</th><th>Статус</th></tr></thead><tbody>${row.homework.map(item => `<tr><td data-label="Дата">${date(item.work.createdAt)}</td><th>${esc(item.work.title)}</th><td data-label="Выполнение">${item.submitted ? "Сдано" : "Не сдано"}</td><td data-label="Результат">${item.review && validScore(item.review) ? `${item.review.points}/${item.review.maxPoints}` : "Нет оценки"}</td><td data-label="Статус">${item.review ? "Проверено" : item.submitted ? "На проверке" : item.overdue ? "Просрочено" : "К выполнению"}</td></tr>`).join("")}</tbody></table></div>` : '<p class="teacher-muted">Домашних работ за период нет.</p>'}</section>`;
  }
  function activityOutcome(attempts, item) {
    const outcome = auth.attemptOutcome(attempts, item.taskId, item.courseSlug, item.assignmentId || "");
    if (item.correct !== false) return outcome;
    const checkNumber = attempts.filter(attempt =>
      attempt.taskId === item.taskId &&
      attempt.courseSlug === item.courseSlug &&
      String(attempt.assignmentId || "") === String(item.assignmentId || "") &&
      (attempt.correct === true || attempt.correct === false) &&
      time(attempt.timestamp) <= time(item.timestamp)
    ).length;
    return { key: "wrong", label: `Ошибка · попытка ${checkNumber}` };
  }
  function taskResults(row) {
    const items = [...row.latest].sort((a, b) => time(b.attempt.timestamp) - time(a.attempt.timestamp));
    return `<section class="teacher-stat-section"><header class="stat-section-head"><div><h3>Результаты заданий</h3><p class="teacher-muted">Последний результат и все попытки по каждому заданию.</p></div><b>${items.length}</b></header><div class="stat-activity-list stat-task-results">${items.map(item => { const attempts = window.TochkaAttemptHistory?.forTask(row.attemptHistory || row.practice, item.attempt.taskId, item.attempt.courseSlug, item.attempt.assignmentId || "") || []; const outcome = latestOutcome({ ...item, checks: attempts.filter(attempt => (attempt.correct === true || attempt.correct === false) && time(attempt.timestamp) <= time(item.attempt.timestamp)).length || item.checks }); return `<article class="stat-task-result"><p class="is-${outcome.key}"><time>${date(item.attempt.timestamp)}</time><button class="teacher-link" data-stats-open-task="${esc(item.attempt.taskId)}" data-stats-course="${esc(item.attempt.courseSlug)}">№${esc(item.attempt.ogeNumber || "?")} · ${esc(item.attempt.topic || "Без темы")}</button><span>${esc(outcome.label)}</span></p>${window.TochkaAttemptHistory?.render(attempts) || ""}</article>`; }).join("") || '<p class="teacher-muted">Решений пока нет.</p>'}</div></section>`;
  }
  function renderActivity(row) {
    return row.practice.slice(0, pageSize).map(item => {
      const outcome = activityOutcome(row.attemptHistory || row.practice, item);
      const attempts = window.TochkaAttemptHistory?.forTask(row.attemptHistory || row.practice, item.taskId, item.courseSlug, item.assignmentId || "") || [];
      return `<article class="stat-task-result"><p class="is-${outcome.key}"><time>${date(item.timestamp)}</time><button class="teacher-link" data-stats-open-task="${esc(item.taskId)}" data-stats-course="${esc(item.courseSlug)}">№${esc(item.ogeNumber || "?")} · ${esc(item.topic || "Без темы")}</button><span>${esc(outcome.label)}</span></p>${window.TochkaAttemptHistory?.render(attempts, { onlyAttempt: item }) || ""}</article>`;
    }).join("") || '<p class="teacher-muted">Попыток пока нет.</p>';
  }
  function studentPage(row, model) {
    const mocks = row.mockReviews.map(item => ({ value: percent(item.review.points, item.review.maxPoints), label: `${item.work.title || "Пробник"} · ${date(item.review.checkedAt)}` }));
    const learning = window.TochkaProgress?.model(row.student.id, { exam: model.exam });
    const learningMetrics = learning ? `${metric("Общий уровень", `LVL ${learning.level.level}`, `${learning.totalXP} XP`)}${metric("Учебная серия", `${learning.streak.current} нед.`, `лучшая: ${learning.streak.best}`)}${metric("Прогноз экзамена", learning.prediction.score === null ? "Нет данных" : `${learning.prediction.score}/${learning.prediction.maxScore}`, learning.prediction.source)}${metric("Освоение программы", `${learning.programProgress}%`, `${learning.topics.filter(item => item.mastery >= 85).length} тем освоено`)}` : "";
    return `<button class="teacher-link stat-back" data-stats-all>← Назад к общей статистике</button><section class="teacher-stat-student"><header><div><h2>${esc(row.student.name)}</h2><p>${examName(model.exam)} · ${esc(row.groups.join(", ") || "Индивидуально")}</p></div><button class="student-secondary" data-teacher-assign-student="${esc(row.student.id)}">Выдать ДЗ</button></header><div class="teacher-stat-pupil-metrics">${learningMetrics}${metric("Средний результат", pct(row.result), row.maxPoints ? `${row.points}/${row.maxPoints} баллов` : "Нет оценок")}${metric("Последний пробник", row.lastMock ? `${row.lastMock.review.points}/${row.lastMock.review.maxPoints}` : "Нет данных")}${metric("Лучший пробник", row.bestMock ? `${row.bestMock.review.points}/${row.bestMock.review.maxPoints}` : "Нет данных")}${metric("Выполнение ДЗ", pct(row.completion), `${row.submitted} из ${row.assigned}`)}${metric("Правильные ответы", pct(row.accuracy), `${row.graded.filter(item => item.correct).length} из ${row.graded.length}`)}${metric("Ошибки", row.answerSummary.wrongAttempts, `${row.answerSummary.wrong} заданий пока не решено`, "wrong")}${metric("Не с первой попытки", row.answerSummary.retry, "решены после ошибки", "retry")}${metric("Посещаемость", pct(row.attendance.rate), `${row.attendance.attended} из ${row.attendance.attended + row.attendance.missed}`)}${metric("Освоено задач", row.latest.filter(item => item.attempt.correct).length, `изучено ${row.latest.length}`)}${metric("Пропущено ДЗ", row.missed)}${metric("Занятий", row.attendance.total)}</div>${taskResults(row)}${chart(row.trend, "Динамика результатов")}<section class="teacher-stat-section"><h3>Темы</h3>${renderTopics(row.topics)}</section><section class="teacher-stat-section"><h3>Номера экзамена</h3>${renderNumbers(row.numbers)}</section>${homework(row)}<section class="teacher-stat-section"><h3>Пробные экзамены</h3>${mocks.length ? chart(mocks, "Динамика пробников") : '<p class="teacher-muted">Пробников за период нет.</p>'}</section><section class="teacher-stat-section"><h3>Посещаемость</h3><div class="stat-inline-metrics">${metric("Посещено", row.attendance.attended)}${metric("Пропущено", row.attendance.missed)}${metric("Отменено", row.attendance.cancelled)}${metric("Перенесено", row.attendance.rescheduled)}${metric("Не отмечено", row.attendance.unmarked)}</div></section><section class="teacher-stat-section"><h3>История активности</h3><div class="stat-activity-list">${renderActivity(row)}</div>${row.practice.length > pageSize ? '<button class="student-secondary" data-stats-more>Показать ещё</button>' : ""}</section></section>`;
  }
  function exportCsv(model) {
    const cell = value => `"${String(value ?? "").replace(/"/g, '""')}"`, rows = model.rows.map(row => [row.student.name, row.groups.join(", "), examName(model.exam), pct(row.result), row.answerSummary.wrongAttempts, row.answerSummary.retry, pct(row.completion), pct(row.attendance.rate), row.lastMock ? `${row.lastMock.review.points}/${row.lastMock.review.maxPoints}` : ""]);
    const csv = "\ufeff" + [["Ученик","Группа","Экзамен","Результат","Ошибки","Не с первой попытки","ДЗ","Посещаемость","Пробник"], ...rows].map(row => row.map(cell).join(";")).join("\r\n"), url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), link = document.createElement("a");
    link.href = url; link.download = `statistika-${model.exam}-${new Date().toISOString().slice(0, 10)}.csv`; document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  }
  function render() {
    const node = document.querySelector("#teacherStatistics"); if (!node || auth?.currentUser?.()?.role !== "teacher") return;
    filters.exam = auth.storage.getItem("tochka-exam-mode") === "ege" ? "ege" : "oge";
    const data = source(), model = buildModel(data, filters); visibleModel = model;
    if (filters.studentId && !model.rows.some(row => row.student.id === filters.studentId)) filters.studentId = "";
    saveView();
    node.innerHTML = `<header class="teacher-stat-heading"><div><h2>Статистика · ${examName(model.exam)}</h2><p class="teacher-muted">Все показатели рассчитаны из настоящих действий учеников.</p></div><button class="student-secondary" data-stats-export>Скачать CSV</button></header><nav class="stat-main-tabs">${[["overview","Обзор"],["students","Ученики"],["groups","Группы"]].map(([value,label]) => `<button data-stats-view="${value}" aria-pressed="${filters.view === value}">${label}</button>`).join("")}</nav><section class="teacher-stat-filters"><label><span>Период</span><select data-stats-filter="period">${[["7","7 дней"],["30","30 дней"],["90","3 месяца"],["all","Всё время"]].map(([value,label]) => `<option value="${value}" ${filters.period === value ? "selected" : ""}>${label}</option>`).join("")}</select></label><label><span>Группа</span><select data-stats-filter="groupId"><option value="">Все группы</option>${data.groups.map(group => `<option value="${esc(group.id)}" ${filters.groupId === group.id ? "selected" : ""}>${esc(group.name)}</option>`).join("")}</select></label><label><span>Поиск</span><input data-stats-search type="search" placeholder="Имя, фамилия или группа" value="${esc(filters.query)}"></label></section>${filters.studentId ? studentPage(model.rows.find(row => row.student.id === filters.studentId), model) : `<div class="teacher-stat-metrics">${metric("Ученики", model.students.length, `активны: ${model.active}`)}${metric("Выполнение ДЗ", pct(model.completion), `пропущено: ${model.missed}`)}${metric("Правильные ответы", pct(model.accuracy), `${model.solved} заданий изучено`)}${metric("Ошибки", model.answerSummary.wrongAttempts, `${model.answerSummary.wrong} заданий пока не решено`, "wrong")}${metric("Не с первой попытки", model.answerSummary.retry, "решены после ошибки", "retry")}${metric("Средний результат", pct(model.result), model.maxPoints ? `${model.points}/${model.maxPoints} баллов` : "Нет оценок")}${metric("Средний пробник", pct(model.mockResult), `${model.mocks.length} результатов`)}${metric("Посещаемость", pct(model.attendance.rate), `${model.attendance.attended} посещено`)}${metric("Проведено занятий", model.attendance.attended + model.attendance.missed)}${metric("Активные ученики", model.active)}${metric("Решено заданий", model.solved)}</div>${filters.view === "overview" ? chart(model.trend, "Средний результат по времени") + `<section class="teacher-stat-section"><h3>Проблемные темы</h3>${renderTopics(model.topics)}</section>` : ""}${roster(model)}${filters.view === "groups" ? `<section class="teacher-stat-section"><h3>Группы</h3><div class="stat-group-list">${data.groups.map(group => { const item = buildModel(data, { ...filters, groupId: group.id, studentId: "", query: "" }); return `<button data-stats-group="${esc(group.id)}"><b>${esc(group.name)}</b><span>${item.students.length} учеников</span><strong>${pct(item.result)}</strong></button>`; }).join("") || '<p class="teacher-muted">Группы ещё не созданы.</p>'}</div></section>` : ""}`}`;
    window.lucide?.createIcons();
  }
  function selectStudent(id) { filters.studentId = id; filters.view = "students"; pageSize = 20; saveView(); }
  document.addEventListener("input", event => { if (!event.target.matches("[data-stats-search]")) return; filters.query = event.target.value; filters.studentId = ""; render(); document.querySelector("[data-stats-search]")?.focus(); });
  document.addEventListener("change", event => { const key = event.target.dataset.statsFilter; if (!key) return; filters[key] = event.target.value; if (key === "groupId") filters.studentId = ""; render(); });
  document.addEventListener("click", event => {
    const target = event.target.closest("[data-stats-student],[data-stats-all],[data-stats-view],[data-stats-group],[data-stats-export],[data-stats-more]"); if (!target) return;
    if (target.dataset.statsStudent) { filters.studentId = target.dataset.statsStudent; filters.view = "students"; pageSize = 20; }
    if ("statsAll" in target.dataset) filters.studentId = "";
    if (target.dataset.statsView) { filters.view = target.dataset.statsView; filters.studentId = ""; }
    if (target.dataset.statsGroup) { filters.groupId = target.dataset.statsGroup; filters.view = "students"; }
    if ("statsExport" in target.dataset && visibleModel) exportCsv(visibleModel);
    if ("statsMore" in target.dataset) pageSize += 20;
    render();
  });
  window.TochkaTeacherStatistics = { render, selectStudent, buildModel };
})();
