(function () {
  const progress = window.TochkaProgress;
  const auth = window.TochkaAuth;
  if (!progress || !auth) return;
  const user = auth.currentUser?.();
  const isStudent = user?.role === "student";
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const icon = (name, label = "") => `<i data-lucide="${name}" aria-hidden="true"></i>${label ? `<span>${esc(label)}</span>` : ""}`;
  const examLabel = exam => progress.EXAMS[exam]?.label || "ОГЭ";
  const score = prediction => prediction.score === null ? "Нет данных" : `${prediction.score} / ${prediction.maxScore}`;
  const topicState = value => value >= 85 ? "mastered" : value >= 70 ? "completed" : value > 0 ? "progress" : "available";

  function current() { return isStudent ? progress.model(user.id) : null; }
  function taskButton(item, className = "student-secondary") {
    if (!item?.courseSlug || !item?.taskId) return "";
    return `<button class="${className}" type="button" data-progress-task="${esc(item.taskId)}" data-progress-course="${esc(item.courseSlug)}">Открыть</button>`;
  }
  function primaryAction(model) {
    const action = model.plan[0];
    if (!action) return '<button class="student-primary" type="button" data-student-tab="tasks">Выбрать тренировку</button>';
    if (action.type === "homework") return `<button class="student-primary" type="button" data-open-homework="${esc(action.assignmentId)}">Продолжить обучение</button>`;
    return `<button class="student-primary" type="button" data-progress-task="${esc(action.taskId)}" data-progress-course="${esc(action.courseSlug)}">Продолжить обучение</button>`;
  }

  function renderHome() {
    const target = document.querySelector("#studentProgressHome");
    if (!target) return;
    if (!isStudent) { target.hidden = true; return; }
    const model = current();
    target.hidden = false;
    const goal = model.preferences.goal ? `${model.preferences.goal} из ${model.config.maxScore}` : "Не задана";
    const examDate = model.daysToExam === null ? "Укажите дату" : `${model.daysToExam} дн.`;
    target.innerHTML = `<section class="progress-home" aria-label="Учебный прогресс">
      <header class="progress-home-head">
        <div><span>${esc(examLabel(model.preferences.exam))} · общий прогресс</span><h2>Уровень ${model.level.level}</h2></div>
        <button class="progress-icon-button" type="button" data-progress-settings title="Настроить цель" aria-label="Настроить цель">${icon("settings-2")}</button>
      </header>
      <div class="progress-home-xp"><div><i style="width:${model.level.progress}%"></i></div><span>${model.level.currentXP} / ${model.level.nextXP} XP</span></div>
      <div class="progress-home-metrics">
        <div><span>Цель</span><b>${esc(goal)}</b></div>
        <div><span>Прогноз</span><b>${esc(score(model.prediction))}</b></div>
        <div><span>Программа</span><b>${model.programProgress}%</b></div>
        <div><span>До экзамена</span><b>${esc(examDate)}</b></div>
        <div><span>Серия</span><b>${model.streak.current} нед.</b></div>
      </div>
      <div class="progress-today">
        <div class="progress-today-copy"><span>Что делать сегодня</span><h3>${esc(model.plan[0]?.title || "Выберите следующую тему")}</h3><p>${esc(model.plan[0]?.note || "Система обновит рекомендации после первого решения.")}</p></div>
        ${primaryAction(model)}
      </div>
      <button class="progress-text-link" type="button" data-student-tab="progress">Подробный прогресс ${icon("arrow-right")}</button>
    </section>`;
    window.lucide?.createIcons();
  }

  function goalCard(model) {
    const predicted = model.prediction.score;
    const goal = model.preferences.goal;
    return `<section class="progress-card progress-goal-card">
      <header><div><span>Путь к цели</span><h3>${goal ? `${predicted === null ? "Прогноз пока не рассчитан" : `Сейчас ${predicted}`} · цель ${goal}` : "Настройте цель экзамена"}</h3></div><button class="student-secondary" data-progress-settings>${icon("settings-2", "Настроить")}</button></header>
      ${predicted === null ? `<p>${esc(model.prediction.source)}. Пройдите диагностику или решите задания, и прогноз появится автоматически.</p><a class="student-primary" href="diagnostic.html">Пройти диагностику</a>` : goal ? `<div class="progress-goal-scale"><i style="width:${Math.round(predicted / model.config.maxScore * 100)}%"></i><b style="left:${Math.round(goal / model.config.maxScore * 100)}%" title="Цель ${goal}"></b></div><p>${model.goalGap ? `До цели осталось набрать ${model.goalGap} балл(а).` : "Цель уже достигнута по текущему прогнозу."}</p>` : `<p>Укажите желаемый результат, чтобы видеть разницу и приоритетные номера.</p>`}
      ${model.suggestedLines.length ? `<div class="progress-suggestions"><span>Быстрее всего усилить</span>${model.suggestedLines.map(line => `<b>№${line.number} · ${line.mastery}%</b>`).join("")}</div>` : ""}
    </section>`;
  }

  function todayCard(model) {
    return `<section class="progress-card progress-plan-card"><header><div><span>Персональный план</span><h3>Что делать дальше</h3></div>${primaryAction(model)}</header>
      <ol>${model.plan.length ? model.plan.map((item, index) => `<li><span>${index + 1}</span><div><b>${esc(item.title)}</b><small>${esc(item.note)}</small></div>${item.type === "homework" ? `<button data-open-homework="${esc(item.assignmentId)}">Открыть</button>` : taskButton(item, "")}</li>`).join("") : '<li class="is-empty"><div><b>План появится после первых решений</b><small>Можно начать с диагностики или выбрать курс.</small></div></li>'}</ol>
    </section>`;
  }

  function mapCard(model) {
    const labels = { locked: "Закрыта", available: "Доступна", in_progress: "Изучается", completed: "Завершена", mastered: "Освоена" };
    const icons = { locked: "lock", available: "circle", in_progress: "play", completed: "check", mastered: "star" };
    return `<section class="progress-card progress-map"><header><div><span>Карта обучения</span><h3>${model.programProgress}% программы освоено</h3></div><button class="student-secondary" data-student-tab="tasks">К курсам</button></header><div class="progress-map-list">${model.stages.map((stage, index) => `<article class="is-${stage.status}"><div class="progress-map-mark">${icon(icons[stage.status])}</div><div><small>Этап ${index + 1} · №${stage.from}–${stage.to}</small><b>${esc(stage.title)}</b><span>${labels[stage.status]} · ${stage.mastery}% освоения</span></div><div class="progress-mini-bar"><i style="width:${stage.mastery}%"></i></div></article>`).join("")}</div></section>`;
  }

  function topicsCard(model) {
    const visible = [...model.weakTopics, ...model.strongTopics].filter((item, index, rows) => rows.findIndex(row => row.topic === item.topic) === index).slice(0, 8);
    return `<section class="progress-card progress-topics"><header><div><span>Освоение тем</span><h3>Сильные и слабые места</h3></div><b>${model.topics.length} тем</b></header>${visible.length ? `<div class="progress-topic-list">${visible.map(item => `<article class="is-${topicState(item.mastery)}"><div><b>${esc(item.topic)}</b><span>${item.solved} задач · ${item.corrected} исправлено</span></div><div class="progress-topic-score"><i style="width:${item.mastery}%"></i><strong>${item.mastery}%</strong></div></article>`).join("")}</div>` : '<p class="progress-empty">Решите несколько заданий, чтобы увидеть освоение тем без случайных оценок.</p>'}
      ${model.weakTopics.length ? `<button class="student-secondary" type="button" data-progress-weak>${icon("wrench", "Исправить слабые места")}</button>` : ""}</section>`;
  }

  function questCard(model) {
    const q = model.quest;
    return `<section class="progress-card progress-quest"><header><div><span>Квест недели</span><h3>${esc(q.title)}</h3></div><b>${q.complete ? "+300 XP" : `${Math.min(q.solved, q.target)} / ${q.target}`}</b></header><div class="progress-quest-bar"><i style="width:${Math.min(100, q.solved / q.target * 100)}%"></i></div><div class="progress-quest-conditions"><span>${q.solved >= q.target ? icon("check") : icon("circle")} ${q.target} задач</span><span>${q.accuracy >= q.accuracyTarget ? icon("check") : icon("circle")} точность ${q.accuracyTarget}% · сейчас ${q.accuracy}%</span></div><p>${q.complete ? "Квест выполнен, награда учтена в общем XP." : "Учитываются реальные решения по геометрии за текущую неделю."}</p></section>`;
  }

  function achievementsCard(model) {
    return `<section class="progress-card progress-achievements"><header><div><span>Достижения</span><h3>${model.achievements.filter(item => item.unlocked).length} открыто</h3></div></header><div>${model.achievements.map(item => `<article class="${item.unlocked ? "is-unlocked" : ""} ${item.rare ? "is-rare" : ""}">${icon(item.unlocked ? "award" : "lock")}<div><b>${esc(item.title)}</b><span>${esc(item.note)}</span><small>${Math.min(item.value, item.target)} / ${item.target}</small></div></article>`).join("")}</div></section>`;
  }

  function challengeCard(model) {
    const daily = model.daily;
    return `<section class="progress-card progress-daily"><header><div><span>Дополнительная практика</span><h3>Задача дня</h3></div><b>${daily.completed ? "Выполнено" : "+10 XP"}</b></header>${daily.task ? `<p>${daily.completed ? "Сегодняшняя задача уже решена верно." : `${esc(daily.task.topic || daily.task.lesson || "Короткое задание")} · №${lineNumber(daily.task) || "?"}`}</p>${daily.completed ? "" : taskButton({ courseSlug: daily.task.courseSlug, taskId: daily.task.id }, "student-primary")}` : '<p>Для выбранной программы пока нет задания с автоматической проверкой.</p>'}</section>`;
  }

  function historyCard(model) {
    return `<section class="progress-card progress-history"><header><div><span>История опыта</span><h3>${model.totalXP} XP всего</h3></div><b>LVL ${model.level.level}</b></header><div>${model.transactions.slice(0, 10).map(item => `<p><span><b>${esc(item.reason)}</b><small>${new Date(item.createdAt).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}</small></span><strong>+${item.amount} XP</strong></p>`).join("") || '<p class="progress-empty">XP появится после первой выполненной задачи.</p>'}</div></section>`;
  }

  function render() {
    const target = document.querySelector("#studentProgressPanel");
    if (!target || !isStudent) return;
    const model = current();
    target.innerHTML = `<header class="progress-page-head"><div><span>${esc(examLabel(model.preferences.exam))}</span><h2>Мой прогресс</h2><p>Здесь только результаты ваших реальных решений, домашних работ и диагностик.</p></div><div class="progress-level"><b>LVL ${model.level.level}</b><span>${model.level.currentXP} / ${model.level.nextXP} XP</span><div><i style="width:${model.level.progress}%"></i></div></div></header>
      <div class="progress-summary">${[["Заданий изучено",model.solved,"list-checks"],["Точность",model.accuracy === null ? "Нет данных" : `${model.accuracy}%`,"target"],["Серия",`${model.streak.current} нед.`,"calendar-check"],["Исправлено ошибок",model.corrected,"rotate-ccw"]].map(([label,value,name]) => `<div>${icon(name)}<span>${esc(label)}</span><b>${esc(value)}</b></div>`).join("")}</div>
      <div class="progress-page-grid">${goalCard(model)}${todayCard(model)}${mapCard(model)}${topicsCard(model)}${questCard(model)}${challengeCard(model)}${achievementsCard(model)}${historyCard(model)}</div>`;
    window.lucide?.createIcons();
  }

  function renderProfile() {
    if (!isStudent) return;
    const root = document.querySelector("#studentProfile");
    if (!root || root.querySelector(".profile-progress-summary")) return;
    const model = current();
    const section = document.createElement("section");
    section.className = "profile-progress-summary";
    section.innerHTML = `<header><div><h2>Учебный прогресс</h2><p>${esc(examLabel(model.preferences.exam))} · уровень ${model.level.level}</p></div><button class="student-secondary" data-student-tab="progress">Подробнее</button></header><div>${[["XP",model.totalXP],["Серия",`${model.streak.current} нед.`],["Решено",model.solved],["Прогноз",score(model.prediction)]].map(([label,value]) => `<article><span>${esc(label)}</span><b>${esc(value)}</b></article>`).join("")}</div><p>${model.achievements.filter(item => item.unlocked).length} достижений · ${model.topics.filter(item => item.mastery >= 85).length} тем освоено</p>`;
    const heading = root.querySelector(".profile-reminder-settings");
    if (heading) heading.after(section); else root.prepend(section);
    window.lucide?.createIcons();
  }

  function settingsDialog() {
    const model = current();
    document.querySelector("#progressSettingsDialog")?.remove();
    const dialog = document.createElement("dialog");
    dialog.id = "progressSettingsDialog";
    dialog.className = "progress-dialog";
    dialog.innerHTML = `<form method="dialog" data-progress-settings-form><header><div><span>Персональная цель</span><h2>Настройка прогресса</h2></div><button type="button" data-progress-close aria-label="Закрыть">${icon("x")}</button></header><label><span>Экзамен</span><select name="exam">${Object.entries(progress.EXAMS).map(([value,item]) => `<option value="${value}" ${model.preferences.exam === value ? "selected" : ""}>${esc(item.label)}</option>`).join("")}</select></label><label><span>Целевой результат</span><input name="goal" type="number" min="1" max="${model.config.maxScore}" value="${model.preferences.goal || ""}" placeholder="Например, ${model.preferences.exam === "oge" ? 25 : 75}"></label><label><span>Дата экзамена</span><input name="examDate" type="date" value="${esc(model.preferences.examDate)}"></label><label class="progress-checkbox"><input type="checkbox" name="leaderboard" ${model.preferences.leaderboard ? "checked" : ""}><span>Участвовать в рейтинге активности группы</span></label><footer><button class="student-secondary" type="button" data-progress-close>Отмена</button><button class="student-primary" type="submit">Сохранить</button></footer><p role="status"></p></form>`;
    document.body.append(dialog);
    dialog.showModal();
    window.lucide?.createIcons();
  }

  function lineNumber(item) { return Number(item?.oge_number ?? item?.ogeNumber ?? item?.exam_number ?? 0); }
  function openTask(button) {
    const url = new URL(location.href);
    url.search = "";
    url.searchParams.set("course", button.dataset.progressCourse);
    url.searchParams.set("task", button.dataset.progressTask);
    location.href = url.toString();
  }

  document.addEventListener("click", event => {
    const task = event.target.closest("[data-progress-task]");
    if (task) { openTask(task); return; }
    if (event.target.closest("[data-progress-settings]")) { settingsDialog(); return; }
    if (event.target.closest("[data-progress-close]")) { document.querySelector("#progressSettingsDialog")?.close(); return; }
    if (event.target.closest("[data-progress-weak]")) {
      const model = current(), weak = model.weakTopics[0];
      const attempt = weak && [...model.attempts].reverse().find(item => String(item.topic || "") === weak.topic);
      if (attempt) openTask({ dataset: { progressCourse: attempt.courseSlug, progressTask: attempt.taskId } });
      else document.querySelector('button[data-student-tab="tasks"]')?.click();
    }
  });
  document.addEventListener("submit", async event => {
    if (!event.target.matches("[data-progress-settings-form]")) return;
    event.preventDefault();
    const form = event.target, data = new FormData(form), exam = data.get("exam"), max = progress.EXAMS[exam].maxScore;
    const goal = data.get("goal") ? Math.max(1, Math.min(max, Number(data.get("goal")))) : null;
    form.querySelector("button[type=submit]").disabled = true;
    try {
      await progress.savePreferences(user.id, { exam, goal, examDate: data.get("examDate"), leaderboard: data.has("leaderboard") });
      await window.TochkaRemote?.flush?.();
      form.closest("dialog").close();
      renderHome(); render();
      if (document.querySelector('[data-student-panel="profile"].is-active')) window.TochkaStudentProfile?.render();
    } catch (error) {
      form.querySelector('[role="status"]').textContent = error.message || "Не удалось сохранить";
      form.querySelector("button[type=submit]").disabled = false;
    }
  });
  window.addEventListener("tochka:remote-update", () => { renderHome(); if (document.querySelector('[data-student-panel="progress"].is-active')) render(); });
  window.addEventListener("tochka:learning-progress", event => {
    renderHome();
    if (document.querySelector('[data-student-panel="progress"].is-active')) render();
    const gained = Number(event.detail?.gainedXP || 0);
    if (!gained) return;
    document.querySelector(".progress-xp-toast")?.remove();
    const toast = document.createElement("div");
    toast.className = "progress-xp-toast";
    toast.setAttribute("role", "status");
    toast.textContent = `+${gained} XP`;
    document.body.append(toast);
    setTimeout(() => toast.remove(), 2400);
  });
  window.TochkaProgressUI = { renderHome, render, renderProfile };
})();
