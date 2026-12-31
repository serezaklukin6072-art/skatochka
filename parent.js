(function () {
  const localStorage = window.TochkaAuth?.storage || globalThis.localStorage;
  const auth = window.TochkaAuth;
  const user = auth.currentUser();
  const app = document.querySelector("#parentApp");
  const summary = document.querySelector("#parentSummary");
  const list = document.querySelector("#parentChildList");
  const courses = window.OGE_COURSES || [];
  const taskById = new Map((window.OGE_TASK_MASTER || []).map((task) => [task.id, task]));

  if (!user || user.role !== "parent") {
    app.innerHTML = `<section class="access-gate"><span class="kicker">НЕТ ДОСТУПА</span><h1>Нужен родительский аккаунт</h1><p>Войди под логином родителя, который выдал преподаватель.</p><a class="button button-primary" href="login.html">Перейти ко входу <span>→</span></a></section>`;
    return;
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
  }

  function formatDateTime(value) {
    return new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  function attemptStatus(item) {
    if (item.status === "correct") return "Верно";
    if (item.status === "photo_missing") return "Нет фото решения";
    if (item.status === "manual") return "На проверке";
    return "Ошибка";
  }

  function progressFor(student, course) {
    let state = {};
    try { state = JSON.parse(localStorage.getItem(auth.progressKey(course.slug, student.id))) || {}; } catch (_) {}
    const tasks = window.OGE_TASKS?.[course.slug] || [];
    const ids = new Set(tasks.map((task) => typeof task === "string" ? task : task.id).filter(Boolean));
    const correct = Array.isArray(state.correctTasks) ? state.correctTasks.filter((id) => ids.has(id)).length : 0;
    return { correct, total: tasks.length, percent: tasks.length ? Math.round(correct / tasks.length * 100) : 0 };
  }

  function metrics(student) {
    const attempts = auth.attemptsFor(student.id);
    const checked = attempts.filter((item) => item.correct !== null);
    const correct = checked.filter((item) => item.correct === true).length;
    const openedCourses = courses.filter((course) => auth.accessState(course.slug, student).allowed);
    const progress = openedCourses.map((course) => progressFor(student, course));
    const totalTasks = progress.reduce((sum, item) => sum + item.total, 0);
    const totalCorrect = progress.reduce((sum, item) => sum + item.correct, 0);
    const errorByNumber = new Map();
    checked.filter((item) => item.correct === false).forEach((item) => {
      const number = String(item.ogeNumber || "—");
      errorByNumber.set(number, (errorByNumber.get(number) || 0) + 1);
    });
    const problems = Array.from(errorByNumber.entries())
      .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
      .slice(0, 6)
      .map(([number, count]) => `№${number} (${count})`);
    return {
      attempts,
      checked,
      errors: checked.length - correct,
      accuracy: checked.length ? Math.round(correct / checked.length * 100) : 0,
      progress: totalTasks ? Math.round(totalCorrect / totalTasks * 100) : 0,
      problems
    };
  }

  function courseRows(student) {
    return courses.map((course) => {
      const access = auth.accessState(course.slug, student);
      const progress = progressFor(student, course);
      return `<div class="student-course-row ${access.allowed ? "is-open" : "is-locked"}"><span>${escapeHtml(course.shortTitle)}</span><b>${access.allowed ? `${progress.percent}%` : "Закрыт"}</b><small>${access.allowed ? `${progress.correct} из ${progress.total} решено верно` : `${access.reason}${access.unlockDate ? ` · ${access.unlockDate}` : ""}`}</small></div>`;
    }).join("");
  }

  function attemptsReport(student) {
    const attempts = auth.attemptsFor(student.id);
    if (!attempts.length) return '<div class="empty-monitoring">Пока нет проверенных заданий.</div>';
    const rows = attempts.slice(0, 80).map((item) => {
      const task = taskById.get(item.taskId);
      const resultClass = item.correct === true ? "is-correct" : item.correct === false ? "is-wrong" : "is-manual";
      const attachmentHtml = item.attachmentDataUrl
        ? `<a class="attempt-photo-link" href="${escapeHtml(item.attachmentDataUrl)}" target="_blank" rel="noopener">Фото решения</a><img class="attempt-photo-thumb" src="${escapeHtml(item.attachmentDataUrl)}" alt="${escapeHtml(item.attachmentName || "Фото решения")}">`
        : "";
      return `<tr class="${resultClass}"><td>${formatDateTime(item.timestamp)}</td><td>№${escapeHtml(item.ogeNumber || "—")}</td><td>${escapeHtml(item.topic || task?.topic || "Задание")}</td><td><strong>${escapeHtml(item.value || "—")}</strong>${attachmentHtml}</td><td>${attemptStatus(item)}</td></tr>`;
    }).join("");
    return `<div class="attempt-number-detail parent-attempts"><table><thead><tr><th>Время</th><th>№ ОГЭ</th><th>Тема</th><th>Ответ ребёнка</th><th>Результат</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function diagnosticReport(student) {
    const diagnostics = auth.diagnosticsFor(student.id);
    if (!diagnostics.length) return '<div class="empty-monitoring">Быстрая диагностика ещё не пройдена.</div>';
    const latest = diagnostics[0];
    return `<article class="diagnostic-log-card"><div class="diagnostic-log-head"><div><span>${formatDateTime(latest.timestamp)}</span><h4>Последняя диагностика</h4></div><b>${latest.totalPercent}%</b><p>Алгебра: ${latest.algebra?.correct ?? 0}/${latest.algebra?.total ?? 0} · Геометрия: ${latest.geometry?.correct ?? 0}/${latest.geometry?.total ?? 0}</p></div><div class="diagnostic-answer-log parent-diagnostic-log">${(latest.answers || []).map((answer) => `<div class="${answer.correct ? "is-correct" : "is-wrong"}"><b>№${escapeHtml(answer.ogeNumber)} · ${escapeHtml(answer.topic)}</b><span>Ответ ребёнка: ${escapeHtml(answer.value || "—")}</span><span>${answer.correct ? "Верно" : "Ошибка"}</span></div>`).join("")}</div></article>`;
  }

  function childCard(student) {
    const item = metrics(student);
    return `<article class="student-card parent-child-card"><div class="student-card-head"><div><span>${escapeHtml(student.className || "Без класса")} · ${escapeHtml(student.login)}</span><h3>${escapeHtml(student.name)}</h3><p>Старт: ${new Date(`${student.startDate}T00:00:00`).toLocaleDateString("ru-RU")} · сейчас ${auth.elapsedWeek(student) + 1}-я неделя</p></div><div class="parent-metrics"><b>${item.progress}%</b><span>общий прогресс</span></div></div><div class="monitoring-summary parent-main-summary"><b>${item.attempts.length}</b><span>попыток</span><b>${item.errors}</b><span>ошибок</span><b>${item.accuracy}%</b><span>точность</span></div><div class="student-course-grid">${courseRows(student)}</div><div class="parent-problems"><b>Где стоит помочь:</b> ${item.problems.length ? escapeHtml(item.problems.join(", ")) : "пока явных проблемных номеров нет"}</div><div class="student-monitoring"><details open><summary>Последние ответы <b>${item.attempts.length}</b></summary>${attemptsReport(student)}</details><details><summary>Быстрая диагностика <b>${auth.diagnosticsFor(student.id).length}</b></summary>${diagnosticReport(student)}</details></div></article>`;
  }

  const children = auth.childrenForParent(user);
  summary.textContent = `${children.length} ${children.length === 1 ? "ребёнок" : "детей"}`;
  list.innerHTML = children.length ? children.map(childCard).join("") : '<div class="empty-students"><b>Дети ещё не привязаны</b><p>Попроси преподавателя открыть кабинет и привязать ученика к этому родительскому аккаунту.</p></div>';
})();
