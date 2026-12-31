(function () {
  const auth = window.TochkaAuth, storage = auth.storage, user = auth.currentUser();
  if (!user || !["student", "teacher"].includes(user.role)) return;
  const pupil = user.role === "student", key = `tochka-lesson-reminders-${user.id}`;
  const viewerTimeZone = window.TochkaSchedule.timeZoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const html = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  let api, query = "", course = "", month = "", status = "", limit = 20, reminderSignature = "";
  function preferences() {
    try { return { enabled: true, minutes: 15, dismissed: {}, ...JSON.parse(storage.getItem(key) || "{}") }; }
    catch (_) { return { enabled: true, minutes: 15, dismissed: {} }; }
  }
  function savePreferences(patch) {
    const next = { ...preferences(), ...patch };
    next.dismissed = Object.fromEntries(Object.entries(next.dismissed || {}).filter(([, until]) => until > Date.now()));
    storage.setItem(key, JSON.stringify(next));
    tick(true);
  }
  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
  function upcoming(now = new Date()) {
    const rows = [];
    for (let day = 0; day <= 7; day++) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + day), key = dateKey(date);
      for (const event of api.events()) {
        for (const occurrence of window.TochkaSchedule.occurrencesForViewerDate(event, key, viewerTimeZone)) {
          const start = new Date(occurrence.startAt), end = new Date(occurrence.endAt);
          if (!Number.isFinite(+start) || end <= now) continue;
          rows.push({ event: occurrence, date: occurrence.sourceDate, start, end, key: `${event.id}:${occurrence.sourceDate}:${occurrence.startAt}` });
        }
      }
    }
    return rows.sort((a, b) => a.start - b.start);
  }
  function when(row, now = new Date()) {
    const minutes = Math.ceil((row.start - now) / 60000);
    if (minutes <= 0) return "Урок идёт сейчас";
    if (minutes <= 60) return `Через ${minutes} мин`;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const day = dateKey(row.start) === dateKey(now) ? "Сегодня" : dateKey(row.start) === dateKey(tomorrow) ? "Завтра" : row.start.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
    return `${day}, ${row.event.displayTime || row.event.time}`;
  }
  function lessonRow(row) {
    const link = window.TochkaSchedule.safeUrl(row.event.link);
    return `<div class="lesson-reminder-copy"><b>${html(row.event.title || "Занятие")}</b><span>${html(when(row))} · ${html(row.event.duration || "60 мин")}</span></div><div class="profile-row-actions"><button type="button" class="student-secondary" data-reminder-lesson="${html(row.event.id)}" data-reminder-date="${html(row.date)}">Открыть урок</button>${link && row.start - Date.now() <= 30 * 60000 ? `<a class="student-primary" href="${html(link)}" target="_blank" rel="noopener noreferrer">Подключиться</a>` : ""}</div>`;
  }
  function dialog(className, label, content) {
    const node = document.createElement("dialog");
    node.className = `profile-dialog ${className}`;
    node.setAttribute("aria-label", label);
    node.innerHTML = `<header><h2>${html(label)}</h2><button class="profile-icon-button" type="button" data-profile-close aria-label="Закрыть" title="Закрыть">${icon("x")}</button></header>${content}`;
    const close = () => { node.close(); node.remove(); };
    node.querySelector("[data-profile-close]").addEventListener("click", close);
    node.addEventListener("cancel", event => { event.preventDefault(); close(); });
    document.body.append(node);
    node.showModal();
    window.lucide?.createIcons();
    return node;
  }
  function openReminders() {
    const node = dialog("lesson-reminders-dialog", "Ближайшие уроки", '<div data-reminder-list></div><footer><button class="student-secondary" type="button" data-reminder-calendar>Расписание</button></footer>');
    node.querySelector("[data-reminder-calendar]").addEventListener("click", () => { node.close(); node.remove(); api.switchTab("schedule"); });
    tick(true);
  }
  function tick(force = false) {
    if (!api) return;
    const rows = upcoming(), pref = preferences();
    const urgent = rows.filter(row => row.start - Date.now() <= Math.max(Number(pref.minutes), ...(row.event.reminders || [])) * 60000);
    const signature = JSON.stringify([rows.map(row => [row.key, row.event.title, row.event.duration, row.event.link, when(row)]), pref]);
    if (!force && reminderSignature === signature) return;
    reminderSignature = signature;
    const count = document.querySelector("[data-reminder-count]");
    count.hidden = !urgent.length;
    count.textContent = urgent.length;
    const home = document.querySelector("#lessonReminderHome");
    home.hidden = !rows.length;
    home.innerHTML = rows.length ? `<div class="lesson-reminder-home">${icon("calendar-clock")}${lessonRow(rows[0])}</div>` : "";
    const list = document.querySelector("[data-reminder-list]");
    if (list) list.innerHTML = rows.length ? rows.map(row => `<article class="lesson-reminder-row">${lessonRow(row)}</article>`).join("") : '<p class="profile-empty">На ближайшую неделю занятий нет.</p>';
    const unseen = pref.enabled && urgent.find(row => !pref.dismissed?.[row.key]);
    let notice = document.querySelector("#lessonReminderNotice");
    if (!unseen) notice?.remove();
    else {
      if (!notice) { notice = document.createElement("aside"); notice.id = "lessonReminderNotice"; notice.setAttribute("role", "status"); notice.setAttribute("aria-live", "polite"); document.body.append(notice); }
      notice.innerHTML = `${lessonRow(unseen)}<button class="profile-icon-button" type="button" data-dismiss-reminder="${html(unseen.key)}" data-reminder-end="${+unseen.end}" aria-label="Скрыть напоминание об этом уроке" title="Скрыть напоминание">${icon("x")}</button>`;
    }
    window.lucide?.createIcons();
  }
  function completed() {
    return api.assignments().map(work => ({ work, result: api.submission(work, user.id) }))
      .filter(row => row.result.ready)
      .map(row => ({ ...row, date: row.result.submittedAt || row.result.review?.checkedAt || row.work.createdAt }))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  function lessonHistory(now = new Date()) {
    const rows=[];
    for(let offset=0;offset<90;offset+=1){const date=new Date(now.getFullYear(),now.getMonth(),now.getDate()-offset),key=dateKey(date);for(const event of api.events()){for(const occurrence of window.TochkaSchedule.occurrencesForViewerDate(event,key,viewerTimeZone)){const start=new Date(occurrence.startAt);if(start>now)continue;const sourceDate=occurrence.sourceDate,marked=occurrence.attendance?.[sourceDate],status=marked&&typeof marked==="object"?marked[user.id]:marked;rows.push({event:occurrence,date:sourceDate,status:status||occurrence.statusByDate?.[sourceDate]||"unmarked",start});}}}return rows.sort((a,b)=>b.start-a.start).slice(0,20);
  }
  const niceDate = value => value ? new Date(value).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" }) : "Без даты";
  function renderRows() {
    const target = document.querySelector("#homeworkArchiveRows");
    if (!target) return;
    const all = completed();
    const rows = all.filter(({ work, result, date }) => (!query || `${work.title} ${api.sourceLabel(work)}`.toLocaleLowerCase("ru-RU").includes(query.toLocaleLowerCase("ru-RU"))) && (!course || (work.kind === "pdf" ? "pdf" : work.courseSlug) === course) && (!month || date.slice(0, 7) === month) && (!status || (status === "checked" ? result.review : !result.review)));
    document.querySelector("#archiveCount").textContent = `${rows.length} из ${all.length}`;
    target.innerHTML = rows.length ? rows.slice(0, limit).map(({ work, result, date }) => `<article class="homework-archive-row"><div><b>${html(work.title)}</b><span>${html(api.sourceLabel(work))} · ${html(niceDate(date))}</span></div><strong class="archive-grade ${result.review ? "is-checked" : ""}">${result.review ? `${html(result.review.points)} / ${html(result.review.maxPoints)} баллов` : "На проверке"}</strong><button type="button" class="student-secondary" data-archive-work="${html(work.id)}">Открыть работу</button></article>`).join("") + (rows.length > limit ? '<button class="student-secondary" type="button" data-archive-more>Показать ещё</button>' : "") : `<p class="profile-empty">${all.length ? "Работ с такими параметрами нет." : "Сданных домашних работ пока нет."}</p>`;
  }
  function render() {
    if (!pupil || !api) return;
    const target = document.querySelector("#studentProfile");
    const all = completed(), checked = all.filter(row => row.result.review).length, pref = preferences();
    const sources = new Map(all.map(({ work }) => [work.kind === "pdf" ? "pdf" : work.courseSlug, api.sourceLabel(work)]));
    target.innerHTML = `<header class="profile-heading"><div>${icon("user-round")}<h2>${html(user.name)}</h2><span>${html(user.className || "Ученик")}</span></div><a class="student-secondary" href="login.html">Аккаунт</a></header>
      <section class="profile-reminder-settings" aria-label="Напоминания"><label><input type="checkbox" data-reminders-enabled ${pref.enabled ? "checked" : ""}>Напоминания об уроках внутри сайта</label><label>Напоминать за <select data-reminder-minutes aria-label="За сколько минут напоминать">${[[15,"15 мин"],[30,"30 мин"],[60,"1 час"],[120,"2 часа"],[1440,"24 часа"]].map(([minutes,label]) => `<option value="${minutes}" ${Number(pref.minutes) === minutes ? "selected" : ""}>${label}</option>`).join("")}</select></label><span class="profile-save-status" role="status"></span></section>
      <section class="profile-lesson-history"><header><h2>История занятий</h2><span>${lessonHistory().length} последних</span></header><div>${lessonHistory().map(row=>`<article><time>${html(row.start.toLocaleDateString("ru-RU",{day:"numeric",month:"short"}))} · ${html(row.event.displayTime || row.event.time)}</time><b>${html(row.event.title||"Занятие")}</b><span>${html(({attended:"Присутствовал",missed:"Отсутствовал",warned:"Предупредил",rescheduled:"Перенос",cancelled:"Отменено"})[row.status]||"Не отмечено")}</span></article>`).join("")||'<p class="profile-empty">История появится после первого занятия.</p>'}</div></section>
      <section class="homework-archive" aria-labelledby="archiveTitle"><header><div><h2 id="archiveTitle">Мои выполненные работы</h2><p>${checked} проверено · ${all.length - checked} на проверке</p></div><span id="archiveCount"></span></header>
      <div class="archive-filters"><label>Поиск<input type="search" data-archive-query value="${html(query)}" placeholder="Название работы"></label><label>Курс<select data-archive-course><option value="">Все курсы и PDF</option>${[...sources].map(([value, label]) => `<option value="${html(value)}" ${value === course ? "selected" : ""}>${html(label)}</option>`).join("")}</select></label><label>Месяц<input type="month" data-archive-month value="${html(month)}"></label><label>Результат<select data-archive-status><option value="">Все работы</option><option value="checked" ${status === "checked" ? "selected" : ""}>Проверено</option><option value="waiting" ${status === "waiting" ? "selected" : ""}>На проверке</option></select></label></div><div id="homeworkArchiveRows"></div></section>`;
    renderRows();
    window.TochkaProgressUI?.renderProfile();
    window.lucide?.createIcons();
  }
  function openWork(id) {
    const row = completed().find(row => row.work.id === id);
    if (!row) return;
    const { work, result, date } = row, review = result.review, submission = work.submissions?.[user.id];
    const tasks = api.tasks(work), attempts = new Map(result.latestAttempts.map(attempt => [String(attempt.taskId), attempt]));
    const node = dialog("homework-archive-dialog", work.title || "Домашняя работа", `<p>${html(api.sourceLabel(work))} · Сдано ${html(niceDate(date))}</p><div class="archive-result"><b>${review ? `${html(review.points)} / ${html(review.maxPoints)} баллов` : "На проверке у преподавателя"}</b>${review?.comment ? `<p>${html(review.comment)}</p>` : ""}</div>${work.note ? `<p class="archive-note">${html(work.note)}</p>` : ""}
      ${work.pdf?.id ? '<button class="student-secondary" type="button" data-archive-pdf>Выданный PDF</button>' : ""}
      ${window.TochkaHomeworkSubmission?.renderFiles(work, user.id) || ""}
      ${!work.pdf?.id && submission?.comment ? `<p class="archive-note">${html(submission.comment)}</p>` : ""}
      <div class="archive-task-list">${tasks.map((task, index) => {
        const attempt = attempts.get(String(task.id));
        const photo = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(attempt?.attachmentDataUrl || "") ? attempt.attachmentDataUrl : "";
        return `<article><h3>Задание ${index + 1}</h3><p>Мой ответ: <b>${html(attempt?.value || "Ответ не сохранён")}</b></p><span class="archive-task-status">${!attempt ? "Нет ответа" : attempt.correct === true ? "Верно" : attempt.correct === false ? "Ошибка в ответе" : review ? "Оценено преподавателем" : "Решение проверяет преподаватель"}</span>${photo ? `<a href="${html(photo)}" download="${html(attempt.attachmentName || "solution.png")}"><img class="archive-solution-photo" src="${html(photo)}" alt="Моё решение"></a>` : ""}<details><summary>Условие задания</summary>${api.statement(task, index, work.courseSlug)}</details></article>`;
      }).join("")}</div>`);
    node.querySelector("[data-archive-pdf]")?.addEventListener("click", () => window.TochkaHomeworkSubmission.view(work.pdf.id, "Условие домашней работы"));
  }
  function init(bridge) {
    api = bridge;
    document.querySelector("[data-open-reminders]").hidden = false;
    if (!pupil) document.querySelectorAll("[data-pupil-only]").forEach(node => node.remove());
    if (pupil) {
      document.querySelectorAll("[data-pupil-only]").forEach(node => { node.hidden = false; });
      const account = document.querySelector('.student-top-actions a[href="login.html"]');
      if (account) { account.href = "index.html?tab=profile"; account.title = "Мой профиль"; account.setAttribute("aria-label", "Мой профиль"); account.innerHTML = icon("user-round"); }
    }
    document.addEventListener("click", event => {
      if (event.target.closest("[data-open-reminders]")) openReminders();
      const lesson = event.target.closest("[data-reminder-lesson]");
      if (lesson) api.openLesson(lesson.dataset.reminderLesson, lesson.dataset.reminderDate);
      const dismiss = event.target.closest("[data-dismiss-reminder]");
      if (dismiss) savePreferences({ dismissed: { ...preferences().dismissed, [dismiss.dataset.dismissReminder]: Number(dismiss.dataset.reminderEnd) } });
      const work = event.target.closest("[data-archive-work]");
      if (work) openWork(work.dataset.archiveWork);
      if (event.target.closest("[data-archive-more]")) { limit += 20; renderRows(); }
    });
    document.addEventListener("input", event => {
      if (event.target.matches("[data-archive-query]")) { query = event.target.value.trim(); limit = 20; renderRows(); }
    });
    document.addEventListener("change", event => {
      const node = event.target;
      if (node.matches("[data-archive-course]")) course = node.value;
      else if (node.matches("[data-archive-month]")) month = node.value;
      else if (node.matches("[data-archive-status]")) status = node.value;
      else if (node.matches("[data-reminders-enabled], [data-reminder-minutes]")) {
        try {
          savePreferences(node.matches("[data-reminders-enabled]") ? { enabled: node.checked } : { minutes: Number(node.value) });
          document.querySelector(".profile-save-status").textContent = "Сохранено";
        } catch (_) { document.querySelector(".profile-save-status").textContent = "Не удалось сохранить настройку"; }
        return;
      } else return;
      limit = 20; renderRows();
    });
    window.addEventListener("tochka:remote-update", () => { tick(true); if (document.querySelector('[data-student-panel="profile"].is-active')) render(); });
    window.addEventListener("focus", () => tick(true));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(true); });
    setInterval(() => { if (!document.hidden) tick(); }, 15000);
    tick(true);
  }
  window.TochkaStudentProfile = { init, render, upcoming, tick, openWork };
})();
