(function () {
  const localStorage = window.TochkaAuth?.storage || globalThis.localStorage;
  if (window.TochkaAuth?.currentUser()?.role !== "teacher") {
    document.querySelector("main").innerHTML = '<h1>Доступ только преподавателю</h1><a href="index.html">В кабинет</a>';
    return;
  }
  const courses = window.OGE_COURSES || [];
  const key = "tochka-custom-tasks";
  const fields = {
    form: document.querySelector("#taskForm"), course: document.querySelector("#courseField"), oge: document.querySelector("#ogeField"),
    module: document.querySelector("#moduleField"), lesson: document.querySelector("#lessonField"), topic: document.querySelector("#topicField"),
    difficulty: document.querySelector("#difficultyField"), text: document.querySelector("#textField"), answer: document.querySelector("#answerField"),
    image: document.querySelector("#imageField"), solution: document.querySelector("#solutionField"), list: document.querySelector("#customTasks"),
    count: document.querySelector("#customCount"), message: document.querySelector("#editorMessage"), mode: document.querySelector("#formMode")
  };
  let tasks = load();
  let savedValue = localStorage.getItem(key);
  let editingId = null;
  let imageData = "";

  function load() { try { return JSON.parse(localStorage.getItem(key)) || []; } catch (_) { return []; } }
  let busy = false;
  async function save(next) {
    if (busy) return false;
    busy = true;
    document.querySelectorAll("button").forEach(button => { button.disabled = true; });
    try {
      const assigned = new Set(window.TochkaAuth.homeworkAssignments().flatMap(work => work.taskIds || []));
      for (const task of tasks) if (assigned.has(task.id) && JSON.stringify(next.find(item => item.id === task.id)) !== JSON.stringify(task)) throw new Error("Задача уже выдана в ДЗ. Создайте новую, чтобы сохранить условия и архив учеников.");
      if (window.TochkaRemote && !window.TochkaAuth.previewInfo()) await window.TochkaRemote.call("/api/storage", { key, value: JSON.stringify(next), expected: savedValue });
      else localStorage.setItem(key, JSON.stringify(next));
      tasks = next;
      savedValue = JSON.stringify(next);
      return true;
    } catch (error) { fields.message.textContent = error.message || "Не удалось сохранить задачу"; return false; }
    finally { busy = false; document.querySelectorAll("button").forEach(button => { button.disabled = false; }); }
  }
  function escapeHtml(value) { return String(value || "").replace(/[&<>"]/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[char])); }
  function courseById(id) { return courses.find((course) => String(course.id) === String(id)); }

  fields.course.innerHTML = courses.map((course) => `<option value="${course.id}">${course.shortTitle}</option>`).join("");

  function resetForm() {
    fields.form.reset(); editingId = null; imageData = ""; fields.mode.textContent = "НОВАЯ ЗАДАЧА"; fields.message.textContent = "";
  }

  function render() {
    fields.count.textContent = tasks.length;
    fields.list.innerHTML = tasks.length ? tasks.map((task) => `<article class="custom-task-card" data-id="${task.id}"><div><span>${escapeHtml(courseById(task.course_id)?.shortTitle || task.course_id)} • ${escapeHtml(task.topic)}</span><h3>${escapeHtml(task.text)}</h3><p>Ответ: <b>${escapeHtml(task.answer)}</b></p></div><div><button type="button" data-action="edit">Изменить</button><button type="button" data-action="delete">Удалить</button></div></article>`).join("") : '<p class="empty-list">Пока пусто. Добавь первую задачу слева.</p>';
    fields.list.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", async () => {
      const card = button.closest("[data-id]"); const id = card.dataset.id;
      if (button.dataset.action === "delete") { if (confirm("Удалить задачу?") && await save(tasks.filter((task) => task.id !== id))) { render(); if (editingId === id) resetForm(); } return; }
      const task = tasks.find((item) => item.id === id); if (!task) return;
      editingId = id; fields.mode.textContent = "РЕДАКТИРОВАНИЕ"; fields.course.value = task.course_id; fields.oge.value = task.oge_number || "";
      fields.module.value = task.module; fields.lesson.value = task.lesson; fields.topic.value = task.topic; fields.difficulty.value = task.difficulty;
      fields.text.value = task.text; fields.answer.value = task.answer; fields.solution.value = task.solution; imageData = task.images?.[0] || "";
      fields.form.scrollIntoView({behavior:"smooth"});
    }));
  }

  let imageRead = Promise.resolve();
  fields.image.addEventListener("change", () => {
    const file = fields.image.files[0]; if (!file) { imageData = ""; return; }
    imageData = "";
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1024 * 1024) { fields.image.value = ""; fields.message.textContent = "Прикрепите PNG, JPEG или WebP размером до 1 МБ."; return; }
    imageRead = new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => { if (fields.image.files[0] === file) { imageData = String(reader.result); fields.message.textContent = "Изображение прикреплено."; } resolve(); };
      reader.onerror = () => { fields.message.textContent = "Не удалось прочитать изображение"; resolve(); };
      reader.readAsDataURL(file);
    });
  });

  fields.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await imageRead;
    const selectedCourse = courseById(fields.course.value);
    const task = {
      id: editingId || "custom-" + Date.now(), course_id: fields.course.value, course_title: selectedCourse?.title || "",
      module: fields.module.value.trim(), lesson: fields.lesson.value.trim(), topic: fields.topic.value.trim(), oge_number: fields.oge.value.trim() || null,
      difficulty: fields.difficulty.value, type: "short_answer", text: fields.text.value.trim(), answer: fields.answer.value.trim(),
      solution: fields.solution.value.trim(), images: imageData ? [imageData] : [], options: [], source_policy: "Пользовательская задача, добавленная локально."
    };
    const next = editingId ? tasks.map((item) => item.id === editingId ? task : item) : [...tasks, task];
    if (!await save(next)) return;
    render(); resetForm(); fields.message.textContent = "Задача сохранена и появилась в выбранном курсе.";
  });

  document.querySelector("#resetForm").addEventListener("click", resetForm);
  document.querySelector("#jsonImport").addEventListener("change", (event) => {
    const file = event.target.files[0]; if (!file) return;
    const reader = new FileReader(); reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result)); const imported = Array.isArray(parsed) ? parsed : Object.values(parsed).flat();
        const valid = imported.filter((task) => task && task.text && task.answer != null).map((task, index) => ({
          id: "imported-" + Date.now() + "-" + index,
          ...Object.fromEntries(['course_id', 'module', 'lesson', 'topic', 'oge_number', 'difficulty', 'text', 'answer', 'solution'].map(key => [key, String(task[key] ?? '')])),
          type: 'short_answer', images: (Array.isArray(task.images) ? task.images : []).filter(image => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)), options: []
        }));
        if (!await save([...tasks, ...valid])) return;
        render(); fields.message.textContent = "Импортировано задач: " + valid.length;
      } catch (_) { fields.message.textContent = "Не удалось прочитать JSON. Проверь формат файла."; }
    }; reader.readAsText(file,"utf-8");
  });
  document.querySelector("#exportButton").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(tasks,null,2)],{type:"application/json"}); const link = document.createElement("a");
    link.href = URL.createObjectURL(blob); link.download = "tochka_custom_tasks.json"; link.click(); URL.revokeObjectURL(link.href);
  });
  render();
  if (window.TochkaRemote) document.querySelector("footer p").textContent = "Материалы сохраняются в общем кабинете.";
})();
