(function () {
  const diagnosticBlueprint = [
    { ogeNumber: 6, preferredId: "bankv3_6_1" },
    { ogeNumber: 9, preferredId: "bankv3_9_1" },
    { ogeNumber: 12, preferredId: "bankv3_12_1" },
    { ogeNumber: 15, preferredId: "bankv3_15_1" },
    { ogeNumber: 16, preferredId: "bankv3_16_1" }
  ];
  const taskMaster = window.OGE_TASK_MASTER || [];
  const byId = new Map(taskMaster.map((task) => [task.id, task]));

  function canUseTask(task) {
    const hasImage = Boolean(task?.task_crop || (Array.isArray(task?.images) && task.images[0]));
    const hasText = Boolean(String(task?.text || task?.statement_md || "").trim());
    return Boolean(task && String(task.answer ?? "").trim() && (hasImage || hasText));
  }

  function pickTask({ ogeNumber, preferredId }) {
    const preferred = byId.get(preferredId);
    if (canUseTask(preferred)) return preferred;
    return taskMaster.find((task) => Number(task.oge_number) === ogeNumber && canUseTask(task));
  }

  const tasks = diagnosticBlueprint.map(pickTask).filter(Boolean);
  const signedInUser = window.TochkaAuth?.currentUser() || null;
  const isTeacher = !window.TochkaAuth || signedInUser?.role === "teacher";
  const answers = {};
  let current = 0;
  let seconds = 12 * 60;
  let interval = null;
  const storage = window.TochkaAuth?.storage || window.localStorage;
  const draftKey = `tochka-diagnostic-draft-${signedInUser?.id || "guest"}`;
  let deadline = 0;
  let sessionId = "";
  let finishing = false;

  function saveDraft() {
    if (!sessionId) return;
    try { storage.setItem(draftKey, JSON.stringify({ sessionId, deadline, current, answers, taskIds: tasks.map(task => task.id) })); } catch (_) {}
  }

  function runTimer() {
    clearInterval(interval);
    const tick = () => {
      seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      els.timer.textContent = formatTime(seconds);
      if (!seconds) finish();
    };
    interval = setInterval(tick, 1000);
    tick();
  }

  const els = {
    intro: document.querySelector("#diagnosticIntro"),
    test: document.querySelector("#diagnosticTest"),
    result: document.querySelector("#diagnosticResult"),
    start: document.querySelector("#startDiagnostic"),
    number: document.querySelector("#diagnosticNumber"),
    timer: document.querySelector("#diagnosticTimer"),
    progress: document.querySelector("#diagnosticProgress"),
    area: document.querySelector("#diagnosticArea"),
    topic: document.querySelector("#diagnosticTopic"),
    image: document.querySelector("#diagnosticImage img"),
    taskText: document.querySelector("#diagnosticTaskText"),
    answerLabel: document.querySelector("#diagnosticAnswerLabel"),
    answer: document.querySelector("#diagnosticAnswer"),
    message: document.querySelector("#diagnosticMessage"),
    prev: document.querySelector("#diagnosticPrev"),
    next: document.querySelector("#diagnosticNext")
  };

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
  }

  function normalize(value) {
    return String(value).trim().toLowerCase().replace(/ё/g, "е").replace(/[−–—]/g, "-").replace(/\s/g, "").replace(/,/g, ".");
  }

  function formatTime(value) {
    return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  }

  function taskArea(task) {
    return Number(task.oge_number) >= 15 ? "Геометрия" : "Алгебра";
  }

  function taskImage(task) {
    if (task.verified_text) return task.verified_figure || "";
    return task.task_crop || (Array.isArray(task.images) ? task.images[0] : "");
  }

  function renderTask() {
    const task = tasks[current];
    const image = taskImage(task);
    const taskText = String(task.verified_text || task.text || task.statement_md || "").trim();
    els.number.textContent = String(current + 1);
    els.progress.style.width = `${(current + 1) / tasks.length * 100}%`;
    els.area.textContent = `${taskArea(task)} · №${task.oge_number} ОГЭ`;
    els.topic.textContent = task.verified_topic || task.topic;
    els.image.hidden = !image;
    els.taskText.hidden = Boolean(image) && !task.verified_text;
    els.image.parentElement.classList.toggle("verified-circle-diagram", Boolean(task.verified_figure));
    els.taskText.textContent = taskText;
    if (image) els.image.src = image;
    else els.image.removeAttribute("src");
    els.image.alt = `Задание №${task.oge_number} ОГЭ: ${task.topic}`;
    els.answerLabel.textContent = `Ответ к №${task.oge_number} ОГЭ`;
    els.answer.value = answers[task.id] || "";
    els.message.textContent = "";
    els.prev.disabled = current === 0;
    els.next.innerHTML = current === tasks.length - 1 ? "Завершить диагностику <span>✓</span>" : "Следующее <span>→</span>";
    els.answer.focus({ preventScroll: true });
  }

  function saveCurrent() {
    const value = els.answer.value.trim();
    if (!value) {
      els.message.textContent = "Введи ответ или нажми «Пропустить».";
      return false;
    }
    answers[tasks[current].id] = value;
    saveDraft();
    return true;
  }

  function start() {
    if (tasks.length !== 5) {
      els.intro.innerHTML = "<h1>Не удалось загрузить задания</h1><p>Обнови страницу и попробуй снова.</p>";
      return;
    }
    els.intro.hidden = true;
    els.result.hidden = true;
    els.test.hidden = false;
    seconds = 12 * 60;
    deadline = Date.now() + seconds * 1000;
    sessionId = crypto.randomUUID();
    current = 0;
    Object.keys(answers).forEach((key) => delete answers[key]);
    els.timer.textContent = formatTime(seconds);
    saveDraft();
    runTimer();
    window.scrollTo({ top: 0, behavior: "auto" });
    renderTask();
  }

  function scoreArea(area) {
    const areaTasks = tasks.filter((task) => taskArea(task) === area);
    const correct = areaTasks.filter((task) => window.TochkaAnswers.check(answers[task.id], task)).length;
    return { correct, total: areaTasks.length, percent: areaTasks.length ? Math.round(correct / areaTasks.length * 100) : 0 };
  }

  function areaText(score, area) {
    if (score.percent === 100) return `${area}: база выглядит уверенно.`;
    if (score.percent >= 50) return `${area}: основа есть, но остаются точечные пробелы.`;
    return `${area}: это направление стоит повторить в первую очередь.`;
  }

  function courseRoute(slug, label) {
    const access = window.TochkaAuth ? window.TochkaAuth.accessState(slug) : { allowed: true };
    return access.allowed ? `<a href="index.html?course=${slug}">${label} →</a>` : '<span class="diagnostic-locked-route">Следующий курс назначит преподаватель</span>';
  }

  async function finish() {
    if (finishing || els.test.hidden) return;
    finishing = true;
    if (!els.test.hidden && els.answer.value.trim()) answers[tasks[current].id] = els.answer.value.trim();
    clearInterval(interval);
    interval = null;
    saveDraft();
    const algebra = scoreArea("Алгебра");
    const geometry = scoreArea("Геометрия");
    const totalCorrect = algebra.correct + geometry.correct;
    const totalPercent = Math.round(totalCorrect / tasks.length * 100);
    const verdict = totalCorrect >= 4 ? "База уже хорошая" : totalCorrect >= 2 ? "Есть опора, но видны пробелы" : "Начни с восстановления базы";
    if (window.TochkaAuth) {
      try { await window.TochkaAuth.recordDiagnostic({
        sessionId,
        totalPercent,
        totalCorrect,
        algebra,
        geometry,
        durationSeconds: 12 * 60 - seconds,
        answers: tasks.map((task) => ({
          taskId: task.id,
          ogeNumber: task.oge_number,
          topic: task.topic,
          area: taskArea(task),
          value: answers[task.id] || "",
          correctAnswer: task.answer || "",
          correct: window.TochkaAnswers.check(answers[task.id], task)
        }))
      }); } catch (error) {
        finishing = false;
        els.message.textContent = error.message || "Не удалось сохранить результат. Нажмите «Завершить» ещё раз.";
        els.next.textContent = "Завершить диагностику";
        return;
      }
    }
    try { storage.removeItem(draftKey); } catch (_) {}
    sessionId = "";
    finishing = false;
    els.test.hidden = true;
    els.result.hidden = false;
    els.result.innerHTML = `
      <div class="diagnostic-result-head"><span class="kicker">РЕЗУЛЬТАТ ДИАГНОСТИКИ</span><h1>${totalCorrect} из ${tasks.length}</h1><h2>${verdict}</h2><p>Короткая проверка базы, не оценка за экзамен.</p><a class="button button-primary" href="index.html">На главную</a></div>
      <div class="diagnostic-domain-grid">
        <article><span>АЛГЕБРА</span><b>${algebra.correct}/${algebra.total}</b><i><em style="width:${algebra.percent}%"></em></i><p>${areaText(algebra, "Алгебра")}</p>${courseRoute("oge-algebra-2026", "Открыть курс алгебры")}</article>
        <article><span>ГЕОМЕТРИЯ</span><b>${geometry.correct}/${geometry.total}</b><i><em style="width:${geometry.percent}%"></em></i><p>${areaText(geometry, "Геометрия")}</p>${courseRoute("oge-geometry-2026", "Открыть курс геометрии")}</article>
      </div>
      <div class="diagnostic-review"><h2>Разбор ответов</h2>${tasks.map((task) => {
        const correct = window.TochkaAnswers.check(answers[task.id], task);
         return `<div class="${correct ? "is-correct" : "is-wrong"}"><b>№${task.oge_number} · ${escapeHtml(task.verified_topic || task.topic)}</b><span>Твой ответ: ${escapeHtml(answers[task.id] || "Пропущено")}</span><span>${isTeacher ? `Правильный ответ: ${escapeHtml(task.answer)}` : (correct ? "Верно" : "Стоит повторить эту тему")}</span></div>`;
      }).join("")}</div>
      <div class="diagnostic-result-actions"><button class="button button-primary" id="restartDiagnostic" type="button">Пройти ещё раз <span>↻</span></button>${courseRoute("oge-express-2026", "Открыть экспресс-маршрут")}</div>`;
    document.querySelector("#restartDiagnostic").addEventListener("click", start);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  els.start.addEventListener("click", start);
  els.image.addEventListener("error", () => {
    const task = tasks[current];
    els.image.hidden = true;
    els.taskText.hidden = false;
    els.taskText.textContent = String(task?.text || task?.statement_md || "Условие задания временно недоступно.").trim();
  });
  els.prev.addEventListener("click", () => {
    answers[tasks[current].id] = els.answer.value.trim();
    current = Math.max(0, current - 1);
    saveDraft();
    renderTask();
  });
  document.querySelector("#diagnosticSkip").addEventListener("click", () => {
    answers[tasks[current].id] = "";
    els.answer.value = "";
    if (current === tasks.length - 1) finish();
    else { current += 1; saveDraft(); renderTask(); }
  });
  els.next.addEventListener("click", () => {
    if (!saveCurrent()) return;
    if (current === tasks.length - 1) finish();
    else { current += 1; saveDraft(); renderTask(); }
  });
  els.answer.addEventListener("keydown", (event) => { if (event.key === "Enter") els.next.click(); });
  els.answer.addEventListener("input", () => {
    answers[tasks[current].id] = els.answer.value;
    saveDraft();
  });
  try {
    const draft = JSON.parse(storage.getItem(draftKey));
    if (draft?.sessionId && Number.isFinite(draft.deadline) && JSON.stringify(draft.taskIds) === JSON.stringify(tasks.map(task => task.id))) {
      sessionId = draft.sessionId;
      deadline = Math.min(draft.deadline, Date.now() + 12 * 60 * 1000);
      current = Math.max(0, Math.min(tasks.length - 1, Number(draft.current) || 0));
      Object.assign(answers, draft.answers || {});
      els.intro.hidden = true;
      els.test.hidden = false;
      renderTask();
      runTimer();
    }
  } catch (_) {}
})();
