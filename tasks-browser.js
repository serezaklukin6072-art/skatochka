(function () {
  const localStorage = window.TochkaAuth?.storage || globalThis.localStorage;
  const allTasks = window.OGE_TASK_MASTER || [];
  const currentUser = window.TochkaAuth?.currentUser() || null;
  let tasks = [];
  const grid = document.querySelector("#globalTaskGrid");
  const numberFilter = document.querySelector("#globalNumber");
  const courseFilter = document.querySelector("#globalCourse");
  const topicFilter = document.querySelector("#globalTopic");
  const difficultyFilter = document.querySelector("#globalDifficulty");
  const answerFilter = document.querySelector("#globalAnswer");
  const resultCount = document.querySelector("#globalResultCount");
  const moreButton = document.querySelector("#globalMore");
  let visibleCount = 36;
  let filtered = tasks.slice();
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);

  const courses = window.OGE_COURSES || [];
  const courseById = new Map(courses.map(course => [String(course.id), course]));
  const taskCourse = task => courseById.get(String(task.course_id));
  tasks = allTasks.filter(task => {
    const course = taskCourse(task);
    return course && (currentUser?.role !== "student" || window.TochkaAuth.canAccess(course.slug, currentUser));
  });
  filtered = tasks.slice();
  const unique = (field) => Array.from(new Set(tasks.map((task) => String(task[field] ?? "")).filter(Boolean))).sort((a, b) => a.localeCompare(b, "ru", { numeric: true }));
  const options = (values, label) => `<option value="all">${label}</option>` + values.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");

  numberFilter.innerHTML = options(unique("oge_number"), "Все номера");
  courseFilter.innerHTML = '<option value="all">Все курсы</option>' + courses.map(course => `<option value="${escapeHtml(course.slug)}">${escapeHtml(course.title)}</option>`).join("");
  topicFilter.innerHTML = options(unique("topic"), "Все темы");
  document.querySelector("#globalTaskCount").textContent = new Intl.NumberFormat("ru-RU").format(tasks.length);

  function isCorrect(task) {
    const slug = taskCourse(task).slug;
    try {
      const key = window.TochkaAuth ? window.TochkaAuth.progressKey(slug) : "tochka-course-" + slug;
      const state = JSON.parse(localStorage.getItem(key)) || {};
      return Array.isArray(state.correctTasks) && state.correctTasks.includes(task.id);
    } catch (_) { return false; }
  }

  function render() {
    const number = numberFilter.value;
    const course = courseFilter.value;
    const topic = topicFilter.value;
    const difficulty = difficultyFilter.value;
    const answer = answerFilter.value;
    filtered = tasks.filter((task) =>
      (number === "all" || String(task.oge_number) === number) &&
      (course === "all" || taskCourse(task).slug === course) &&
      (topic === "all" || task.topic === topic) &&
      (difficulty === "all" || task.difficulty === difficulty) &&
      (answer === "all" || task.answer_type === answer)
    );
    const shown = filtered.slice(0, visibleCount);
    resultCount.textContent = new Intl.NumberFormat("ru-RU").format(filtered.length) + " заданий";
    grid.innerHTML = shown.map((task) => {
      const image = Array.isArray(task.images) && task.images.length ? task.images[0] : "";
      const solved = isCorrect(task);
      return `<a class="global-task-card${solved ? " is-solved" : ""}" href="index.html?course=${encodeURIComponent(taskCourse(task).slug)}&amp;task=${encodeURIComponent(task.id)}">
        <div class="global-task-image">${image ? `<img src="${escapeHtml(image)}" alt="Исходный фрагмент задания №${task.oge_number}">` : ""}</div>
        <div class="global-task-copy"><span>№${task.oge_number} · ${escapeHtml(taskCourse(task).shortTitle)}</span><h2>${escapeHtml(task.topic)}</h2><b>${solved ? "Решено верно ✓" : "Открыть лист с заданием →"}</b></div>
      </a>`;
    }).join("");
    moreButton.hidden = visibleCount >= filtered.length;
  }

  [numberFilter, courseFilter, topicFilter, difficultyFilter, answerFilter].forEach((select) => select.addEventListener("change", () => { visibleCount = 36; render(); }));
  document.querySelector("#globalReset").addEventListener("click", () => {
    [numberFilter, courseFilter, topicFilter, difficultyFilter, answerFilter].forEach((select) => { select.value = "all"; });
    visibleCount = 36;
    render();
  });
  moreButton.addEventListener("click", () => { visibleCount += 36; render(); });
  render();
})();
