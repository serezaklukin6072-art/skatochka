(function () {
  const root = document.querySelector("#multiplicationGame");
  if (!root) return;
  const remote = window.TochkaRemote;
  const auth = window.TochkaAuth;
  let phase = "idle";
  let game = null;
  let countdown = 3;
  let message = "";
  let timer = null;
  let session = emptySession();
  let state = remote?.snapshot?.multiplication || null;

  const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const formatTime = value => `${(Math.max(0, Number(value) || 0) / 1000).toFixed(2).replace(".", ",")} с`;
  const currentUser = () => auth?.currentUser?.();
  const isTeacher = () => currentUser()?.role === "teacher";
  const isPlayer = () => ["student", "teacher"].includes(currentUser()?.role) && !auth?.previewInfo?.();
  const syncState = () => { state = remote?.snapshot?.multiplication || state; };
  const renderIcons = () => window.lucide?.createIcons?.();

  function emptySession() {
    return { solved: 0, mistakes: 0, segments: 0, xp: 0 };
  }

  function leaderboard() {
    const rows = state?.leaderboard || [];
    return `<section class="multiplication-ranking" aria-labelledby="multiplicationRankingTitle">
      <header><div><span>Контрольная серия: 20 примеров</span><h3 id="multiplicationRankingTitle">Топ всех игроков</h3></div>${icon("trophy")}</header>
      <ol>${rows.map(item => `<li class="${item.isSelf ? "is-self" : ""}">
        <span class="multiplication-rank">${item.rank}</span>
        <span><b>${html(item.name)}${item.isSelf ? " · ты" : ""}</b><small>${item.mistakes ? `${item.mistakes} ош. со штрафом` : "без ошибок"}</small></span>
        <strong>${formatTime(item.durationMs)}</strong>
      </li>`).join("") || `<li class="multiplication-empty">Первое место пока свободно</li>`}</ol>
    </section>`;
  }

  function summary() {
    const earned = state?.todayXp || 0;
    const maximum = (state?.xpPerRun || 10) * (state?.dailyRunLimit || 3);
    return `<div class="multiplication-summary" aria-label="Статистика игры">
      <div><span>${icon("gauge")} Личный рекорд</span><b>${state?.personalBest ? formatTime(state.personalBest.durationMs) : "—"}</b></div>
      <div><span>${icon(isTeacher() ? "trophy" : "sparkles")} ${isTeacher() ? "Результат" : "EXP сегодня"}</span><b>${isTeacher() ? "В общем топе" : `${earned} / ${maximum}`}</b></div>
      <div><span>${icon("infinity")} Примеры</span><b>Без конца</b></div>
    </div>`;
  }

  function idleStage() {
    return `<div class="multiplication-intro">
      <span class="multiplication-kicker">Бесконечная тренировка</span>
      <h2>Решай в своём темпе</h2>
      <p>После каждого ответа появляется новый пример. Каждые 20 ответов становятся контрольной серией для рейтинга${isTeacher() ? ". Результат преподавателя сохраняется в общем топе" : " и дают 10 EXP"}.</p>
      <button class="student-primary multiplication-start" type="button" data-multiply-start>${icon("play")} Начать</button>
    </div>`;
  }

  function countdownStage() {
    return `<div class="multiplication-countdown" aria-live="assertive"><span>Приготовься</span><b>${countdown}</b></div>`;
  }

  function loadingStage() {
    return `<div class="multiplication-countdown" aria-live="polite"><span>${session.segments ? "Следующая серия" : "Готовим примеры"}</span><b class="multiplication-loading">•••</b></div>`;
  }

  function playingStage() {
    const question = game.questions[game.index];
    const number = session.solved + 1;
    return `<div class="multiplication-play">
      <div class="multiplication-play-head">
        <span>Пример ${number}</span>
        <strong>${icon("timer")} <span data-multiply-timer>0,00 с</span></strong>
        <span>${session.mistakes} ${session.mistakes === 1 ? "ошибка" : "ошибок"}</span>
      </div>
      <progress max="${game.questionCount}" value="${game.index}" aria-label="До следующей контрольной серии"></progress>
      <div class="multiplication-question" aria-live="polite"><b>${question.a}</b><span>×</span><b>${question.b}</b><span>=</span></div>
      <form data-multiply-answer autocomplete="off">
        <label><span class="multiplication-sr-only">Ответ</span><input name="answer" type="number" min="0" max="100" step="1" inputmode="numeric" required autofocus></label>
        <button class="student-primary" type="submit" aria-label="Ответить">${icon("arrow-right")}</button>
      </form>
      <p class="multiplication-feedback ${message ? "is-visible" : ""}" aria-live="assertive">${html(message)}</p>
      <button class="multiplication-stop" type="button" data-multiply-stop>${icon("circle-stop")} Закончить тренировку</button>
    </div>`;
  }

  function resultStage() {
    const xpText = isTeacher() ? "В общем топе" : session.xp ? `+${session.xp} EXP` : state?.rewardedRunsToday >= state?.dailyRunLimit ? "Лимит EXP на сегодня" : "Нет завершённой серии";
    return `<div class="multiplication-result">
      <span class="multiplication-result-icon">${icon(session.mistakes ? "circle-check" : "badge-check")}</span>
      <h2>Тренировка завершена</h2>
      <strong>${session.solved}</strong><span class="multiplication-result-unit">примеров решено</span>
      <div class="multiplication-result-grid">
        <div><span>Ошибки</span><b>${session.mistakes}</b></div>
        <div><span>Серии по 20</span><b>${session.segments}</b></div>
        <div><span>Батл‑пасс</span><b>${xpText}</b></div>
      </div>
      ${message ? `<p class="multiplication-note">${html(message)}</p>` : ""}
      <button class="student-primary multiplication-start" type="button" data-multiply-start>${icon("rotate-ccw")} Продолжить</button>
    </div>`;
  }

  function unavailableStage() {
    return `<div class="multiplication-intro"><span class="multiplication-kicker">Тренировка</span><h2>Игра доступна ученикам и преподавателю</h2><p>Войдите в учебный кабинет, чтобы решать примеры.</p></div>`;
  }

  function stage() {
    if (!isPlayer() || !remote) return unavailableStage();
    if (phase === "countdown") return countdownStage();
    if (phase === "loading") return loadingStage();
    if (phase === "playing") return playingStage();
    if (phase === "result") return resultStage();
    return idleStage();
  }

  function render() {
    syncState();
    root.innerHTML = `<header class="multiplication-heading">
        <div><span>Тренажёр на скорость</span><h1>Таблица умножения</h1><p>Новые примеры появляются без остановки.</p></div>
        <div class="multiplication-reward"><span>${icon(isTeacher() ? "trophy" : "sparkles")} ${isTeacher() ? "Рейтинг" : "Награда"}</span><b>${isTeacher() ? "Общий топ" : "10 EXP"}</b><small>${isTeacher() ? "каждые 20 ответов" : "за каждые 20 ответов"}</small></div>
      </header>
      ${summary()}
      <div class="multiplication-layout"><section class="multiplication-stage" aria-label="Игровое поле">${stage()}</section>${leaderboard()}</div>`;
    renderIcons();
    if (phase === "playing") {
      root.querySelector('input[name="answer"]')?.focus();
      startTimer();
    }
  }

  function renderStage() {
    const node = root.querySelector(".multiplication-stage");
    if (!node) return render();
    node.innerHTML = stage();
    renderIcons();
    if (phase === "playing") {
      root.querySelector('input[name="answer"]')?.focus();
      startTimer();
    }
  }

  function startTimer() {
    clearInterval(timer);
    const tick = () => {
      const node = root.querySelector("[data-multiply-timer]");
      if (node && game?.startedAt) node.textContent = formatTime(Date.now() - game.startedAt + game.mistakes * (state?.penaltyMs || 2000));
    };
    tick();
    timer = setInterval(tick, 53);
  }

  async function loadSegment() {
    const value = await remote.call("/api/rpc", { method: "startMultiplicationGame", args: [] });
    game = { ...value, index: 0, mistakes: 0 };
    phase = "playing";
    renderStage();
  }

  async function begin() {
    if (!isPlayer() || ["countdown", "loading", "playing"].includes(phase)) return;
    session = emptySession();
    message = "";
    phase = "countdown";
    for (countdown = 3; countdown >= 1; countdown--) {
      renderStage();
      await new Promise(resolve => setTimeout(resolve, 650));
      if (phase !== "countdown") return;
    }
    phase = "loading";
    renderStage();
    try {
      await loadSegment();
    } catch (error) {
      phase = "idle";
      message = error.message;
      render();
      const intro = root.querySelector(".multiplication-intro");
      if (intro && message) intro.insertAdjacentHTML("beforeend", `<p class="multiplication-error" role="alert">${html(message)}</p>`);
    }
  }

  function finish() {
    if (phase !== "playing" && phase !== "loading") return;
    clearInterval(timer);
    game = null;
    message = "";
    phase = "result";
    render();
  }

  function clearFeedback(text) {
    setTimeout(() => {
      if (phase !== "playing" || message !== text) return;
      message = "";
      const node = root.querySelector(".multiplication-feedback");
      if (node) {
        node.textContent = "";
        node.classList.remove("is-visible");
      }
    }, 1600);
  }

  async function answer(form) {
    if (phase !== "playing" || !game) return;
    const input = form.elements.answer;
    const button = form.querySelector('button[type="submit"]');
    input.disabled = button.disabled = true;
    try {
      const result = await remote.call("/api/rpc", { method: "answerMultiplicationGame", args: [game.id, input.value] });
      session.solved += 1;
      if (!result.correct) session.mistakes += 1;
      game.mistakes = result.mistakes;
      const answerMessage = result.correct ? "" : `Неверно. Правильный ответ: ${result.correctAnswer} · +${(state?.penaltyMs || 2000) / 1000} секунды`;
      if (result.completed) {
        clearInterval(timer);
        state = result.state;
        session.segments += 1;
        session.xp += result.xpAwarded || 0;
        const checkpoint = isTeacher() ? "20 готово · продолжаем" : result.xpAwarded ? `20 готово · +${result.xpAwarded} EXP` : "20 готово · продолжаем";
        message = answerMessage ? `${checkpoint}. ${answerMessage}` : checkpoint;
        window.dispatchEvent(new Event("tochka:remote-update"));
        phase = "loading";
        renderStage();
        await loadSegment();
        render();
        clearFeedback(message);
        return;
      }
      game.index = result.index;
      message = answerMessage;
      renderStage();
      if (message) {
        root.querySelector(".multiplication-play")?.classList.add("is-error");
        clearFeedback(message);
      }
    } catch (error) {
      clearInterval(timer);
      game = null;
      phase = "result";
      message = error.message;
      render();
    }
  }

  root.addEventListener("click", event => {
    if (event.target.closest("[data-multiply-start]")) begin();
    if (event.target.closest("[data-multiply-stop]")) finish();
  });
  root.addEventListener("submit", event => {
    const form = event.target.closest("[data-multiply-answer]");
    if (!form) return;
    event.preventDefault();
    answer(form);
  });
  window.addEventListener("tochka:remote-update", () => {
    syncState();
    if (!["playing", "countdown", "loading"].includes(phase)) render();
  });
  window.TochkaMultiplication = { render };
  render();
})();
