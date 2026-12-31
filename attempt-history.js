(function () {
  "use strict";

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
  const timestamp = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
  const dateTime = value => timestamp(value) ? new Date(value).toLocaleString("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "Время не сохранено";
  const taskKey = row => JSON.stringify([String(row.userId || ""), String(row.courseSlug || ""), String(row.assignmentId || ""), String(row.taskId || "")]);

  function forTask(attempts, taskId, courseSlug, assignmentId = "") {
    return (Array.isArray(attempts) ? attempts : []).filter(row =>
      String(row.taskId || "") === String(taskId || "") &&
      String(row.courseSlug || "") === String(courseSlug || "") &&
      String(row.assignmentId || "") === String(assignmentId || "")
    );
  }

  function result(row) {
    if (row.status === "photo_missing") return { key: "manual", label: "Нет фото решения" };
    if (row.correct === true) return { key: "correct", label: "Верно" };
    if (row.correct === false) return { key: "wrong", label: "Ошибка" };
    return { key: "manual", label: "Ручная проверка" };
  }

  function render(attempts, options = {}) {
    const rows = (Array.isArray(attempts) ? attempts : []).map((row, index) => ({ row, index }))
      .sort((a, b) => timestamp(a.row.timestamp) - timestamp(b.row.timestamp) || Number(a.row.attemptNumber || 0) - Number(b.row.attemptNumber || 0) || b.index - a.index)
      .map(item => item.row);
    if (!rows.length) return '<div class="teacher-attempt-empty">Ученик ещё не проверял ответ.</div>';
    let checkNumber = 0;
    const details = rows.map((row, index) => {
      const outcome = result(row);
      const isCheck = row.status !== "photo_missing" && (row.correct === true || row.correct === false);
      if (isCheck) checkNumber += 1;
      if (options.onlyAttempt && row !== options.onlyAttempt && (!row.id || row.id !== options.onlyAttempt.id)) return "";
      const label = isCheck ? `Попытка ${checkNumber}` : row.status === "photo_missing" ? "Отправка без фото" : `Решение ${index + 1}`;
      const savedAnswer = String(row.correctAnswer ?? "").trim() ? row.correctAnswer : options.correctAnswer;
      const attachment = /^(?:data:image\/(?:png|jpe?g|webp|gif);base64,|https?:\/\/)/i.test(String(row.attachmentDataUrl || ""))
        ? `<a class="teacher-attempt-photo" href="${escapeHtml(row.attachmentDataUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(row.attachmentDataUrl)}" alt="${escapeHtml(row.attachmentName || "Фото решения")}" loading="lazy"><span>Открыть фото решения</span></a>` : "";
      return `<details class="teacher-attempt is-${outcome.key}" data-attempt-id="${escapeHtml(row.id || "")}"><summary><b>${escapeHtml(label)}</b><span class="teacher-attempt-result">${escapeHtml(outcome.label)}</span><time datetime="${escapeHtml(row.timestamp || "")}">${escapeHtml(dateTime(row.timestamp))}</time><span class="teacher-attempt-toggle" aria-hidden="true">+</span></summary><div class="teacher-attempt-body"><div class="teacher-attempt-answer"><span>Ответ ученика</span><pre>${escapeHtml(String(row.value ?? "") === "" ? "Ответ не указан" : row.value)}</pre></div>${String(savedAnswer ?? "").trim() ? `<div class="teacher-attempt-key"><span>Правильный ответ</span><pre>${escapeHtml(savedAnswer)}</pre></div>` : ""}${attachment}</div></details>`;
    }).join("");
    return `<div class="teacher-attempt-history">${options.onlyAttempt ? "" : `<div class="teacher-attempt-heading"><b>Все попытки · ${rows.length}</b><span>Нажмите на попытку, чтобы увидеть ответ</span></div>`}${details}</div>`;
  }

  function renderGroups(attempts, options = {}) {
    const groups = new Map();
    (Array.isArray(attempts) ? attempts : []).forEach(row => {
      const key = taskKey(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    const courses = [...(window.OGE_COURSES || []), ...(window.EGE_COURSES || [])];
    return [...groups.values()].sort((a, b) => Math.max(...b.map(row => timestamp(row.timestamp))) - Math.max(...a.map(row => timestamp(row.timestamp))))
      .map(rows => {
        const latest = rows.slice().sort((a, b) => timestamp(b.timestamp) - timestamp(a.timestamp))[0];
        const task = options.getTask?.(latest) || {};
        const title = options.getTitle?.(latest) || `№${latest.ogeNumber || task.oge_number || "?"} · ${latest.topic || task.topic || "Задание"}`;
        const course = courses.find(item => item.slug === latest.courseSlug);
        const context = options.getContext?.(latest) || `${course?.shortTitle || course?.title || (String(latest.courseSlug || "").startsWith("ege-") ? "ЕГЭ" : "ОГЭ")} · ${latest.assignmentId ? "Домашняя работа" : "Практика"}`;
        const outcome = result(latest);
        const taskLink = options.taskLink?.(latest);
        return `<details class="teacher-attempt-group is-${outcome.key}"><summary><span><b>${escapeHtml(title)}</b><small>${escapeHtml(context)}</small></span><span class="teacher-attempt-group-count">Попыток: ${rows.length}</span><em>${escapeHtml(outcome.label)}</em><span class="teacher-attempt-toggle" aria-hidden="true">+</span></summary><div class="teacher-attempt-group-body">${render(rows, { correctAnswer: task.answer })}${taskLink ? `<a class="teacher-attempt-task-link" href="${escapeHtml(taskLink)}">Открыть задание</a>` : ""}</div></details>`;
      }).join("") || '<div class="teacher-attempt-empty">Ученик ещё не проверял задания.</div>';
  }

  window.TochkaAttemptHistory = { forTask, render, renderGroups };
})();
