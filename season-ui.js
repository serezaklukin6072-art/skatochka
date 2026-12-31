(function () {
  const season = window.TochkaSeason;
  const auth = window.TochkaAuth;
  const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  let month = season.monthKey();
  let viewedStudentId = "";
  const viewedStudentKey = "tochka-season-viewed-student-v1";
  try { viewedStudentId = sessionStorage.getItem(viewedStudentKey) || ""; } catch (_) {}
  let historyLimit = 10;
  let currentMonth = season.monthKey();
  let returnFocus;
  const teacher = () => auth.currentUser()?.role === "teacher";
  const monthLabel = key => new Date(`${key}-15T12:00:00+05:00`).toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: "Asia/Yekaterinburg" });
  const dateLabel = value => new Date(value).toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "Asia/Yekaterinburg" });
  const name = row => teacher() ? row.student.name : season.nickname(row.student.id);
  const icons = () => window.lucide?.createIcons();
  function rowFor(model) { return model.rows.find(row => row.student.id === auth.currentUser()?.id); }
  function progressMeter(row) {
    const maximum = season.levels[season.levels.length - 1].xp;
    const value = Math.min(maximum, Math.max(0, row?.xp || 0));
    const percent = Math.floor(value / maximum * 100);
    const full = value >= maximum;
    return `<div class="season-progress-meter ${full ? "is-complete" : ""}"><div class="season-progress-heading"><span>${full ? "Все награды открыты" : "Прогресс сезона"}</span><b>${percent}%</b></div><div class="season-progress-track"><progress max="${maximum}" value="${value}" aria-label="Заполнение баттлпасса" aria-valuetext="${value} из ${maximum} очков, ${percent}%"></progress><div class="season-progress-ticks" aria-hidden="true">${season.levels.slice(1, -1).map(level => `<span style="left:${level.xp / maximum * 100}%" title="${html(level.name)}: ${level.xp} очков"></span>`).join("")}</div></div><div class="season-progress-scale"><span>0</span><span>${maximum.toLocaleString("ru-RU")} очков</span></div></div>`;
  }
  function badge(row) { return `<span class="season-badge">${icon(row?.level.icon || "flag")}</span>`; }
  function renderHome() {
    const node = document.querySelector("#seasonHome");
    const user = auth.currentUser();
    if (!node || !["teacher", "student"].includes(user?.role)) return;
    const model = season.model();
    const row = rowFor(model);
    node.innerHTML = teacher()
      ? `<div class="season-home-copy"><span class="season-eyebrow">${html(monthLabel(model.month))}</span><b>Сезон учеников</b><span>${model.rows.filter(row => row.xp > 0).length} участников с очками · 3 призовых места</span></div><button class="student-secondary" data-student-tab="season">${icon("trophy")} Рейтинг и призы</button>`
      : `${badge(row)}<div class="season-home-copy"><span class="season-eyebrow">${html(monthLabel(model.month))}</span><b>${html(row?.level.name || "Участник")} <span class="season-xp">${row?.xp || 0} очков</span></b>${progressMeter(row)}<span>${row?.next ? `До следующего уровня ${row.next.xp - row.xp} очков` : row ? "Все уровни сезона открыты" : "Первый уровень: 100 очков"}${row?.rank ? ` · Место ${row.rank}` : ""}</span></div><button class="student-secondary" data-student-tab="season">Мой сезон ${icon("arrow-right")}</button>`;
    icons();
  }
  function ruleHtml() {
    return `<dl class="season-rules"><div><dt>Основное ДЗ</dt><dd>До 100 EXP за работу: доля верных ответов × 100. За неделю учитываются две лучшие автоматически проверяемые работы.</dd></div><div><dt>ДЗ после проверки</dt><dd>PDF и работы с развёрнутыми решениями дают до 100 EXP по выставленному вами результату.</dd></div><div><dt>Пробник</dt><dd>До 100 EXP пропорционально итоговому баллу. Если пробник проверяется автоматически, EXP появится после сдачи; иначе — после вашей проверки.</dd></div><div><dt>Вовремя</dt><dd>Ещё 20 EXP за основное ДЗ, сданное до срока минимум на 80%. Время сезона: Екатеринбург, UTC+5.</dd></div><div><dt>Со звёздочкой</dt><dd>До 50 EXP за усложнённую работу. Открывается после основного ДЗ той же недели на 80%.</dd></div><div><dt>Таблица умножения</dt><dd>10 EXP за завершённый раунд из 20 примеров. В батл‑пасс входят три раунда в день, максимум 30 EXP.</dd></div><div><dt>Регулярность</dt><dd>30 EXP после завершения недели, если все её основные работы выполнены минимум на 80%.</dd></div><div><dt>Выбор преподавателя</dt><dd>При выдаче каждого ДЗ или пробника можно включить начисление общей EXP либо выбрать «Без EXP».</dd></div></dl>`;
  }
  function passHeading(model, row) {
    return `<div class="season-section-heading season-pass-heading"><h3>Баттлпасс</h3>${teacher() ? `<div class="season-pass-controls"><label><span>Ученик</span><select data-season-student ${model.rows.length ? "" : "disabled"}>${model.rows.length ? [...model.rows].sort((a, b) => a.student.name.localeCompare(b.student.name, "ru")).map(item => `<option value="${html(item.student.id)}" ${item.student.id === row?.student.id ? "selected" : ""}>${html(item.student.name)}</option>`).join("") : '<option>Ученики не добавлены</option>'}</select></label>${row ? `<button class="teacher-icon-button" data-teacher-preview="${html(row.student.id)}" title="Тестировать как ученик" aria-label="Тестировать как ученик">${icon("eye")}</button>` : ""}</div>` : ""}</div>`;
  }
  function personal(model, row) {
    const xp = row?.xp || 0;
    return `<section class="season-personal">${passHeading(model, row)}<div class="season-personal-heading">${badge(row)}<div><span class="season-eyebrow">${html(teacher() ? row?.student.name || "Пока нет учеников" : season.nickname(auth.currentUser().id))}</span><h3>${html(row?.level.name || "Участник")}</h3></div><strong>${xp}<small>очков</small></strong></div>${progressMeter(row)}<div class="season-progress-caption"><span>${row?.rank ? `Место ${row.rank}` : "Пока без места"}</span><span>${row?.next ? `Ещё ${row.next.xp - xp} до «${html(row.next.name)}»` : row ? "Все уровни открыты" : "100 очков до первого успеха"}</span></div><div class="season-breakdown">${[["ДЗ", (row?.mainPoints || 0) + (row?.gradedPoints || 0)], ["Пробники", row?.mockPoints], ["Вовремя", row?.timelyPoints], ["Усложнения", row?.challengePoints], ["Таблица", row?.multiplicationPoints], ["Регулярность", row?.regularityPoints]].map(([label, value]) => `<div><b>${value || 0}</b><span>${label}</span></div>`).join("")}</div></section>`;
  }
  function track(row) {
    return `<section class="season-section"><h3>Уровни сезона</h3><ol class="season-track">${season.levels.map((level, index) => {
      const unlocked = (row?.xp || 0) >= level.xp;
      return `<li class="${unlocked ? "is-unlocked" : ""}" ${row?.level.xp === level.xp ? 'aria-current="step"' : ""}><span class="season-level-number">${index + 1}</span>${icon(level.icon)}<b>${html(level.name)}</b><small>${level.xp} очков</small><span class="season-level-state">${unlocked ? "Открыт" : icon("lock-keyhole")}</span></li>`;
    }).join("")}</ol></section>`;
  }
  function workList(model, row) {
    const current = season.monthKey() === month;
    if (!row || !current) return "";
    const items = row.assigned.filter(item => item.status !== "archived" && !item.submissions?.[row.student.id]);
    return `<section class="season-section"><h3>Работы сезона</h3><div class="season-work-list">${items.map(item => {
      const challenge = item.season.mode === "challenge";
      const reviewed = item.season.mode === "graded";
      const mock = item.season.mode === "mock";
      const locked = challenge && !season.canStart(item, row.student.id);
      const reward = mock ? "Пробник · до 100 EXP" : reviewed ? "ДЗ после проверки · до 100 EXP" : challenge ? "Со звёздочкой · до 50 EXP" : "Основное ДЗ · до 100 + 20 EXP";
      return `<div><span class="season-work-icon">${icon(mock ? "file-chart-column" : challenge ? "star" : "clipboard-check")}</span><span><b>${html(item.title)}</b><small>${reward} · до ${dateLabel(item.season.dueAt)}</small>${locked ? '<small>После основного ДЗ этой недели на 80%</small>' : ""}</span><button class="student-secondary" data-open-homework="${html(item.id)}" ${locked ? "disabled" : ""}>${locked ? icon("lock-keyhole") : "Решать"}</button></div>`;
    }).join("") || '<p class="season-muted">Новых работ сезона пока нет.</p>'}</div></section>`;
  }
  function history(row) {
    if (!row) return "";
    return `<section class="season-section"><h3>История очков</h3><div class="season-history">${row.events.slice(0, historyLimit).map(event => `<div><span>${icon(event.kind === "regularity" ? "calendar-check" : event.kind === "challenge" ? "star" : event.kind === "multiplication" ? "timer" : event.kind === "mock" ? "file-chart-column" : "check")}</span><span><b>${html(event.title)}</b><small>${dateLabel(event.at)}${event.bonus ? ` · +${event.bonus} за срок` : ""}</small></span><strong>+${event.points + event.bonus}</strong></div>`).join("") || '<p class="season-muted">Начислений пока нет.</p>'}</div>${row.events.length > historyLimit ? '<button class="season-text-button" data-season-more>Показать ещё</button>' : ""}${row.work.some(item => !item.counted) ? '<p class="season-muted">Остальные работы сохранены. В зачёте действуют недельные лимиты.</p>' : ""}</section>`;
  }
  function globalRanking(model) {
    const userId = auth.currentUser()?.id;
    return `<aside class="season-global-ranking" aria-labelledby="seasonGlobalRankingTitle">
      <header><div><span>Один рейтинг для всех</span><h3 id="seasonGlobalRankingTitle">Общий топ</h3></div>${icon("trophy")}</header>
      <ol>${model.rows.map(item => `<li class="${item.student.id === userId ? "is-self" : ""}">
        <span>${item.rank || "—"}</span>
        <span class="season-rank-icon">${icon(item.level?.icon || "flag")}</span>
        <span><b>${html(name(item))}${item.student.id === userId ? " · ты" : ""}</b><small>${html(item.level?.name || "Участник")}</small></span>
        <strong>${item.xp || 0}<small>EXP</small></strong>
        ${teacher() ? `<button class="teacher-icon-button" data-teacher-statistics="${html(item.student.id)}" title="Статистика ученика" aria-label="Статистика: ${html(item.student.name)}">${icon("chart-no-axes-combined")}</button>` : ""}
      </li>`).join("") || '<li class="season-empty">Добавьте учеников, чтобы появился общий рейтинг.</li>'}</ol>
      <footer>${model.rows.length} ${model.rows.length === 1 ? "участник" : "участников"}</footer>
    </aside>`;
  }
  function render() {
    const node = document.querySelector("#seasonPanel");
    if (!node || !["teacher", "student"].includes(auth.currentUser()?.role)) return;
    const model = season.model(month);
    const row = teacher() ? model.rows.find(item => item.student.id === viewedStudentId) || [...model.rows].sort((a, b) => a.student.name.localeCompare(b.student.name, "ru"))[0] : rowFor(model);
    if (teacher()) viewedStudentId = row?.student.id || "";
    const prizes = season.prizes(month);
    const months = season.months();
    const upcoming = month > season.monthKey();
    node.innerHTML = `<header class="season-heading"><div><span class="season-eyebrow">${model.closed ? "Сезон завершён" : upcoming ? "Сезон ещё не начался" : "Месячный сезон"}</span><h2>${html(monthLabel(month))}</h2><p>${model.closed ? "Итоги месяца" : upcoming ? `Старт ${dateLabel(`${month}-01T00:00:00+05:00`)}` : `Финиш ${dateLabel(model.end)}`} · 3 призовых места</p></div><div class="season-controls"><label><span class="season-sr-only">Месяц</span><select data-season-month>${months.map(key => `<option value="${key}" ${key === month ? "selected" : ""}>${html(monthLabel(key))}</option>`).join("")}</select></label><button class="teacher-icon-button" data-season-rules title="Правила сезона" aria-label="Правила сезона">${icon("circle-help")}</button><button class="teacher-icon-button" ${teacher() ? "data-season-prizes" : "data-season-nickname"} title="${teacher() ? "Настроить призы" : "Имя в рейтинге"}" aria-label="${teacher() ? "Настроить призы" : "Имя в рейтинге"}">${icon(teacher() ? "settings-2" : "pencil")}</button></div></header>
      <div class="season-dashboard-layout"><main class="season-dashboard-main">
        ${personal(model, row)}
        ${track(row)}
        ${teacher() ? `<div class="season-local-status">${window.TochkaRemote ? "Общий сезон · результаты хранятся на сервере" : "Локальный сезон · результаты хранятся в этом браузере"}</div>` : ""}
      </main>${globalRanking(model)}</div>
      <section class="season-section"><div class="season-section-heading"><h3>${model.closed ? "Победители месяца" : "Три призовых места"}</h3>${teacher() ? '<button class="season-text-button" data-season-prizes>Настроить призы</button>' : ""}</div><ol class="season-podium">${[0, 1, 2].map(index => {
        const leader = model.leaders[index];
        return `<li><div class="season-prize-rank">${icon(index === 0 ? "trophy" : "medal")}<b>${index + 1} место</b></div><strong>${html(prizes[index])}</strong><div class="season-leader">${leader ? `<b>${html(name(leader))}</b><span>${leader.xp} очков</span>` : '<span>Место пока свободно</span>'}</div></li>`;
      }).join("")}</ol></section>
      <div class="season-columns"><div>${teacher() ? `<section class="season-section"><h3>Начисления</h3><div class="season-breakdown">${[["За ДЗ", item => (item.mainPoints || 0) + (item.gradedPoints || 0)], ["Пробники", item => item.mockPoints || 0], ["За сроки", item => item.timelyPoints || 0], ["Усложнения", item => item.challengePoints || 0], ["Таблица", item => item.multiplicationPoints || 0], ["Регулярность", item => item.regularityPoints || 0]].map(([label, value]) => `<div><b>${model.rows.reduce((sum, item) => sum + value(item), 0)}</b><span>${label}</span></div>`).join("")}</div><button class="student-primary" data-start-homework>Выдать ДЗ</button></section>` : history(row)}</div><div>${teacher() ? `<section class="season-section"><h3>Правила начисления</h3>${ruleHtml()}</section>` : `${workList(model, row)}<section class="season-section"><h3>Учебные недели</h3><div class="season-weeks">${(row?.weekly || []).filter(week => week.required).map(week => `<div>${icon(week.regularity ? "circle-check" : "calendar-days")}<span><b>${dateLabel(`${week.week}T12:00:00+05:00`)} · ${week.completed}/${week.required} ДЗ</b><small>${week.regularity ? "Завершена · +30 очков" : model.closed || Date.now() > week.weekEnd ? "Без бонуса" : "Бонус после завершения недели"}</small></span></div>`).join("") || '<p class="season-muted">Учебные недели появятся вместе с основными ДЗ.</p>'}</div></section>`}</div></div>`;
    icons();
  }
  function closeDialog() {
    document.querySelector("#seasonDialog")?.close();
    document.querySelector("#seasonDialog")?.remove();
    if (returnFocus?.isConnected) returnFocus.focus();
  }
  function dialog(title, body) {
    returnFocus = document.activeElement;
    const node = document.createElement("dialog");
    node.id = "seasonDialog";
    node.className = "teacher-dialog season-dialog";
    node.setAttribute("aria-labelledby", "seasonDialogTitle");
    node.innerHTML = `<header><h2 id="seasonDialogTitle">${html(title)}</h2><button class="teacher-icon-button" data-season-close aria-label="Закрыть">${icon("x")}</button></header>${body}`;
    document.body.appendChild(node);
    node.addEventListener("cancel", event => { event.preventDefault(); closeDialog(); });
    node.showModal();
    icons();
  }
  document.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-season-close")) closeDialog();
    if (button.hasAttribute("data-season-rules")) dialog("Правила сезона", ruleHtml());
    if (button.hasAttribute("data-season-more")) { historyLimit += 10; render(); }
    if (button.hasAttribute("data-season-prizes") && teacher()) dialog(`Призы · ${monthLabel(month)}`, `<form data-season-form="prizes">${season.prizes(month).map((prize, index) => `<label class="teacher-field"><span>${index + 1} место</span><input name="prize" maxlength="100" value="${html(prize === "Приз пока не назначен" ? "" : prize)}" required></label>`).join("")}<p class="teacher-form-error" aria-live="polite"></p><footer><button class="student-secondary" type="button" data-season-close>Отмена</button><button class="student-primary" type="submit">Сохранить</button></footer></form>`);
    if (button.hasAttribute("data-season-nickname") && !teacher()) dialog("Имя в рейтинге", `<form data-season-form="nickname"><label class="teacher-field"><span>Публичное имя</span><input name="nickname" minlength="2" maxlength="24" value="${html(season.nickname(auth.currentUser().id))}" required></label><p class="teacher-form-error" aria-live="polite"></p><footer><button class="student-secondary" type="button" data-season-close>Отмена</button><button class="student-primary" type="submit">Сохранить</button></footer></form>`);
  });
  document.addEventListener("change", event => {
    if (event.target.matches("[data-season-month]")) { month = event.target.value; historyLimit = 10; render(); }
    if (event.target.matches("[data-season-student]") && teacher()) {
      viewedStudentId = event.target.value;
      try { sessionStorage.setItem(viewedStudentKey, viewedStudentId); } catch (_) {}
      render();
      document.querySelector("[data-season-student]")?.focus({ preventScroll: true });
    }
    if (event.target.matches('[name="workType"]')) syncAssignmentFields(event.target.form);
  });
  document.addEventListener("submit", async event => {
    const form = event.target.closest("[data-season-form]");
    if (!form) return;
    event.preventDefault();
    try {
      const data = new FormData(form);
      if (form.dataset.seasonForm === "prizes") await season.savePrizes(month, data.getAll("prize"));
      else await season.saveNickname(data.get("nickname"));
      closeDialog(); render(); renderHome();
    } catch (error) { form.querySelector(".teacher-form-error").textContent = error.message; }
  });
  function refresh() {
    const nextMonth = season.monthKey();
    if (month === currentMonth) month = nextMonth;
    currentMonth = nextMonth;
    renderHome();
    if (document.querySelector('[data-student-panel="season"].is-active')) render();
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("storage", event => { if (event.key?.startsWith("tochka-")) refresh(); });
  function syncAssignmentFields(form) {
    const fieldset = form?.querySelector("[data-season-assignment-options]");
    if (!fieldset) return;
    const type = form.querySelector('[name="workType"]')?.value === "mock" ? "mock" : "homework";
    const automatic = fieldset.dataset.seasonAutomatic === "true";
    const allowed = new Set(type === "mock" ? ["mock", "off"] : automatic ? ["main", "challenge", "off"] : ["graded", "off"]);
    fieldset.querySelectorAll("[data-season-option]").forEach(label => {
      const input = label.querySelector("input");
      const visible = allowed.has(input.value);
      label.hidden = !visible;
      input.disabled = !visible;
    });
    const checked = fieldset.querySelector('input[name="seasonMode"]:checked');
    if (!checked || checked.disabled) fieldset.querySelector(`input[value="${type === "mock" ? "mock" : automatic ? "main" : "graded"}"]`).checked = true;
    const help = fieldset.querySelector("[data-season-help]");
    if (help) help.textContent = type === "mock" ? "EXP начислится по итоговому результату пробника." : automatic ? "Можно учитывать результат автоматически или не начислять EXP." : "EXP начислится после того, как вы проверите работу и выставите балл.";
  }
  function assignmentFields(tasks, initialType = "homework") {
    const automatic = season.eligible(tasks);
    const initialMode = initialType === "mock" ? "mock" : automatic ? "main" : "graded";
    const option = (mode, label, visible) => `<label data-season-option="${mode}" ${visible ? "" : "hidden"}><input type="radio" name="seasonMode" value="${mode}" ${mode === initialMode ? "checked" : ""} ${visible ? "" : "disabled"}><span>${label}</span></label>`;
    return `<fieldset class="season-assignment-options" data-season-assignment-options data-season-automatic="${automatic}"><legend>Общая EXP</legend><div>${option("main", "Учитывать ДЗ", initialType !== "mock" && automatic)}${option("graded", "Учитывать после проверки", initialType !== "mock" && !automatic)}${option("challenge", "Со звёздочкой", initialType !== "mock" && automatic)}${option("mock", "Учитывать пробник", initialType === "mock")}${option("off", "Без EXP", true)}</div><small data-season-help>${initialType === "mock" ? "EXP начислится по итоговому результату пробника." : automatic ? "Можно учитывать результат автоматически или не начислять EXP." : "EXP начислится после того, как вы проверите работу и выставите балл."}</small></fieldset>`;
  }
  function assignmentLabel(assignment) {
    if (!assignment.season) return "";
    const labels = { challenge: "Со звёздочкой · до 50 EXP", graded: "ДЗ · до 100 EXP после проверки", mock: "Пробник · до 100 EXP", main: "Сезон · до 100 + 20 EXP" };
    return `<span class="season-assignment-label">${labels[assignment.season.mode] || labels.main}</span>`;
  }
  function submissionReward(assignment) {
    if (!assignment?.season || teacher()) return "";
    const model = season.model(assignment.season.month);
    const row = rowFor(model);
    const result = row?.work.find(item => item.assignment.id === assignment.id);
    if (!result) return model.closed ? '<span class="season-muted">Сезон завершён, очки за позднюю сдачу не начисляются.</span>' : "";
    const total = result.counted ? result.points : 0;
    return `<span class="season-submission-result">${icon("sparkles")} ${total ? `+${total} очков сезона${result.onTime ? `, включая ${result.onTime} за срок` : ""}` : result.counted ? "0 очков за эту работу" : "Работа сохранена, недельный лимит зачёта уже набран"}</span>`;
  }
  window.TochkaSeasonUI = { render, renderHome, assignmentFields, assignmentLabel, submissionReward, syncAssignmentFields };
})();
