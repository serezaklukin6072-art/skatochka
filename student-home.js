(function () {
  const localStorage = window.TochkaAuth.storage;
  const courses = window.OGE_COURSES || [];
  const tasksByCourse = window.OGE_TASKS || {};
  if (!courses.length || !Object.keys(tasksByCourse).length) {
    document.querySelector(".student-workspace").innerHTML = '<section role="alert"><h1>Не удалось загрузить курсы</h1><p>Проверьте подключение и обновите страницу.</p><button class="student-primary" type="button" data-reload-courses>Повторить загрузку</button></section>';
    document.querySelector("[data-reload-courses]").addEventListener("click", () => location.reload());
    document.documentElement.classList.remove("student-booting");
    return;
  }
  const auth = window.TochkaAuth;
  const homeworkFiles = window.TochkaHomeworkFiles;
  const user = auth?.currentUser?.() || null;
  const scheduleKey = "tochka-schedule-events-v1";
  const workingHoursKey = "tochka-working-hours-v1";
  const appStateKey = `tochka-student-app-state-${user?.id || "guest"}`;
  const viewerTimeZone = window.TochkaSchedule.timeZoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone);

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const today = new Date();
  let selectedDate = toDateKey(today);
  let calendarView = localStorage.getItem("tochka-calendar-view") || (window.matchMedia?.("(max-width: 760px)").matches ? "day" : "week");
  let examMode = localStorage.getItem("tochka-exam-mode") === "ege" ? "ege" : "oge";
  let activeScheduleSlot = null;
  let scheduleModalOpen = false;
  let scheduleEditing = null;
  let scheduleDrag = null;
  let suppressScheduleClickUntil = 0;
  let scheduleFilters = { exam: "all", kind: "all", person: "", query: "" };
  let courseReturnTab = "home";
  let activeCourseSlug = "";
  let activeCourseGroup = "";
  let activeCourseNumber = "";
  let linkedTaskId = "";
  let activeHomeworkAssignmentId = "";
  let homeworkTaskIndex = 0;
  let homeworkRunnerObserver = null;
  let homeworkFilter = "active";
  let teacherHomeworkFilter = "all";
  let homeworkRecipients = {};
  let homeworkAssignModalOpen = false;
  let homeworkAssignCourseSlug = "";
  let homeworkFlashMessage = "";
  let homeworkStartModalOpen = false;
  let homeworkPdfModalOpen = false;
  let homeworkPdfPreviewUrl = "";
  let homeworkReviewAssignmentId = "";
  let homeworkReviewStudentId = "";
  let homeworkReviewFlashMessage = "";
  let expandedPracticalTopic = "";
  let activePracticalTopic = "";
  let activePracticalNumber = "1";
  let activeTrialVariant = "variant_1";
  const homeworkTaskSelection = new Set();
  const courseSolutionFiles = new Map();

  const ruDate = new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long" });
  const userName = user?.name || "ученик";
  const isTeacher = user?.role === "teacher";
  const isParent = user?.role === "parent";
  const isTeacherPreview = Boolean(auth?.isTeacherPreview?.());
  let students = typeof auth?.students === "function" ? auth.students() : [];
  let parents = typeof auth?.parents === "function" ? auth.parents() : [];
  let groups = typeof auth?.groups === "function" ? auth.groups() : [];
  let availableCourses = user?.role === "student"
    ? courses.filter((course) => auth?.canAccess?.(course.slug, user))
    : courses;
  function refreshAvailableCourses() {
    const current = auth?.currentUser?.() || user;
    availableCourses = current?.role === "student"
      ? courses.filter(course => auth?.canAccess?.(course.slug, current))
      : courses;
  }
  const programCourses = () => isTeacher ? availableCourses.filter(course => course.slug.startsWith("ege-") === (examMode === "ege")) : availableCourses;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
  }

  function readAppState() {
    try {
      return JSON.parse(localStorage.getItem(appStateKey)) || {};
    } catch (_) {
      return {};
    }
  }

  function saveAppState(patch = {}) {
    try {
      const activePanel = $(".student-tab-panel.is-active")?.dataset.studentPanel || "home";
      const previous = readAppState();
      localStorage.setItem(appStateKey, JSON.stringify({
        ...previous,
        tab: patch.tab || activePanel,
        courseSlug: patch.courseSlug ?? activeCourseSlug,
        courseReturnTab: patch.courseReturnTab || courseReturnTab,
        homeworkAssignmentId: patch.homeworkAssignmentId ?? activeHomeworkAssignmentId,
        homeworkTaskIndex,
        selectedDate: patch.selectedDate || selectedDate,
        updatedAt: new Date().toISOString()
      }));
    } catch (_) {}
  }

  function toDateKey(date) {
    const normalized = new Date(date);
    const offset = normalized.getTimezoneOffset();
    return new Date(normalized.getTime() - offset * 60000).toISOString().slice(0, 10);
  }

  function fromDateKey(value) {
    return new Date(`${value}T00:00:00`);
  }

  function readScheduleEvents() {
    try {
      const value = JSON.parse(localStorage.getItem(scheduleKey));
      return Array.isArray(value) ? value : [];
    } catch (_) {
      return [];
    }
  }

  function readWorkingHours() {
    const fallback = { 1:["10:00","01:00"], 2:["10:00","01:00"], 3:["10:00","01:00"], 4:["10:00","01:00"], 5:["10:00","01:00"], 6:["10:00","01:00"], 7:null };
    try {
      const saved = JSON.parse(localStorage.getItem(workingHoursKey) || "null");
      const legacy = { 1:["14:00","21:00"], 2:["14:00","21:00"], 3:null, 4:["14:00","21:00"], 5:["14:00","20:00"], 6:["10:00","18:00"], 7:null };
      const previous = { 1:["10:00","22:00"], 2:["10:00","22:00"], 3:["10:00","22:00"], 4:["10:00","22:00"], 5:["10:00","22:00"], 6:["10:00","20:00"], 7:null };
      if ([legacy, previous].some(value => JSON.stringify(saved) === JSON.stringify(value))) return fallback;
      return { ...fallback, ...(saved || {}) };
    } catch (_) { return fallback; }
  }

  async function writeWorkingHours(value) {
    if (window.TochkaRemote && !auth.previewInfo()) await window.TochkaRemote.call("/api/storage", { key: workingHoursKey, value: JSON.stringify(value), expected: localStorage.getItem(workingHoursKey) });
    else localStorage.setItem(workingHoursKey, JSON.stringify(value));
  }

  async function writeScheduleEvents(events) {
    window.TochkaSchedule.validate(events);
    if (window.TochkaRemote && !auth.previewInfo()) {
      await window.TochkaRemote.call("/api/storage", { key: scheduleKey, value: JSON.stringify(events), expected: localStorage.getItem(scheduleKey) });
    } else localStorage.setItem(scheduleKey, JSON.stringify(events));
  }

  function visibleScheduleEvents() {
    const events = readScheduleEvents();
    if (isTeacher) return events.filter(event => {
      const exam = String(event.examType || (String(event.course || "").startsWith("ege-") ? "ege" : "oge"));
      const person = event.participantType === "group" ? event.groupId : event.studentId;
      return (scheduleFilters.exam === "all" || exam === scheduleFilters.exam)
        && (scheduleFilters.kind === "all" || (scheduleFilters.kind === "group" ? event.participantType === "group" : event.participantType !== "group"))
        && (!scheduleFilters.person || person === scheduleFilters.person)
        && (!scheduleFilters.query || [event.title, studentById(event.studentId)?.name, groups.find(group => group.id === event.groupId)?.name].join(" ").toLocaleLowerCase("ru").includes(scheduleFilters.query.toLocaleLowerCase("ru")));
    });
    if (!user?.id) return [];
    const groupIds = new Set(groups.filter(group => (group.studentIds || []).includes(user.id)).map(group => group.id));
    return events.filter((event) => event.studentId === user.id || event.studentId === "all" || groupIds.has(event.groupId));
  }

  function eventsForDate(dateKey) {
    return visibleScheduleEvents()
      .flatMap(event => window.TochkaSchedule.occurrencesForViewerDate(event, dateKey, viewerTimeZone))
      .sort((a, b) => String(a.displayTime || "").localeCompare(String(b.displayTime || "")));
  }

  function scheduleParticipantIds(event) {
    if (event.participantType === "group") return groups.find(group => group.id === event.groupId)?.studentIds || [];
    return event.studentId === "all" ? students.map(student => student.id) : [event.studentId].filter(Boolean);
  }

  function scheduleParticipantLabel(event) {
    if (event.participantType === "group") {
      const group = groups.find(item => item.id === event.groupId);
      return group ? `${group.name} · ${(group.studentIds || []).length} учеников` : "Группа";
    }
    return studentById(event.studentId)?.name || "Все ученики";
  }

  function scheduleConflicts(candidate, ignoreId = "", occurrenceDate = candidate.date) {
    const start = window.TochkaSchedule.occurrenceInstant(candidate, occurrenceDate)?.getTime();
    if (!Number.isFinite(start)) return [];
    const end = start + durationToMinutes(candidate.duration) * 60000;
    const participantIds = new Set(scheduleParticipantIds(candidate));
    return readScheduleEvents().flatMap(event => {
      if (event.id === ignoreId) return [];
      for (let offset = -2; offset <= 2; offset += 1) {
        const sourceDate = toDateKey(addDays(fromDateKey(occurrenceDate), offset));
        const occurrence = window.TochkaSchedule.occurrence(event, sourceDate);
        if (!occurrence) continue;
        const otherStart = window.TochkaSchedule.occurrenceInstant(occurrence, sourceDate)?.getTime();
        const otherEnd = otherStart + durationToMinutes(occurrence.duration) * 60000;
        if (!Number.isFinite(otherStart) || start >= otherEnd || end <= otherStart) continue;
        const shared = scheduleParticipantIds(event).some(id => participantIds.has(id));
        return [{ event: occurrence, teacher: true, student: shared }];
      }
      return [];
    });
  }

  function recurringConflicts(candidate, ignoreId = "") {
    const rule = window.TochkaSchedule.recurrence(candidate), limit = rule?.until ? Math.min(370, Math.max(1, Math.ceil((fromDateKey(rule.until) - fromDateKey(candidate.date)) / 86400000) + 1)) : rule ? 370 : 1;
    for (let offset = 0; offset < limit; offset += 1) {
      const date = toDateKey(addDays(fromDateKey(candidate.date), offset));
      if (!window.TochkaSchedule.occurs(candidate, date)) continue;
      const conflict = scheduleConflicts(candidate, ignoreId, date);
      if (conflict.length) return { ...conflict[0], date };
    }
    return null;
  }

  function courseBySlug(slug) {
    return courses.find((course) => course.slug === slug) || null;
  }

  function studentById(id) {
    return students.find((student) => student.id === id) || null;
  }

  function courseTasks(course) {
    if (!course) return [];
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem("tochka-custom-tasks")) || []; } catch (_) {}
    return (tasksByCourse[course.slug] || []).concat(custom.filter(task => String(task.course_id) === String(course.id)));
  }

  function homeworkAssignmentsForUser() {
    if (isTeacher && typeof auth?.homeworkAssignments === "function") return auth.homeworkAssignments();
    if (user?.role === "student" && typeof auth?.homeworkForStudent === "function") return auth.homeworkForStudent(user.id);
    return [];
  }

  function isPdfHomework(assignment) {
    return assignment?.kind === "pdf" || Boolean(assignment?.pdf?.id);
  }

  function homeworkSourceLabel(assignment) {
    return isPdfHomework(assignment) ? "PDF-файл" : normalizeCourseTitle(courseBySlug(assignment?.courseSlug));
  }

  function homeworkPdfSize(assignment) {
    return homeworkFiles?.formatSize?.(assignment?.pdf?.size) || "PDF";
  }

  function activeHomeworkAssignment() {
    if (!activeHomeworkAssignmentId) return null;
    return homeworkAssignmentsForUser().find((assignment) => assignment.id === activeHomeworkAssignmentId) || null;
  }

  function visibleCourseTasks(course) {
    const tasks = courseTasks(course);
    const assignment = activeHomeworkAssignment();
    if (!assignment || assignment.courseSlug !== course?.slug) return tasks;
    const ids = new Set(Array.isArray(assignment.taskIds) ? assignment.taskIds.map(String) : []);
    return tasks.filter((task) => ids.has(String(task?.id)));
  }

  function assignmentStudentIds(assignment) {
    if (assignment?.season?.studentIds) return assignment.season.studentIds;
    const ids = new Set(Array.isArray(assignment?.studentIds) ? assignment.studentIds : []);
    Object.keys(assignment?.submissions || {}).forEach(id => ids.add(id));
    Object.keys(assignment?.reviews || {}).forEach(id => ids.add(id));
    const targetGroups = new Set(Array.isArray(assignment?.groupIds) ? assignment.groupIds : []);
    groups.forEach((group) => {
      if (!targetGroups.has(group.id)) return;
      (group.studentIds || []).forEach((id) => ids.add(id));
    });
    return Array.from(ids);
  }

  function assignmentProgressForStudent(assignment, studentId) {
    if (isPdfHomework(assignment)) {
      const submitted = Boolean(assignment?.submissions?.[studentId]?.submittedAt);
      return { completed: submitted ? 1 : 0, correct: 0, total: 1, percent: submitted ? 100 : 0 };
    }
    const taskIds = new Set(Array.isArray(assignment?.taskIds) ? assignment.taskIds.map(String) : []);
    if (!taskIds.size || !studentId) return { completed: 0, correct: 0, total: taskIds.size, percent: 0 };
    const latest = new Map();
    assignmentAttemptsForStudent(assignment, studentId).forEach(attempt => {
      if (!latest.has(String(attempt.taskId))) latest.set(String(attempt.taskId), attempt);
    });
    return {
      completed: latest.size,
      correct: [...latest.values()].filter(attempt => attempt.correct === true).length,
      total: taskIds.size,
      percent: Math.round(latest.size / taskIds.size * 100)
    };
  }

  function assignmentProgress(assignment) {
    if (!isTeacher) return assignmentProgressForStudent(assignment, user?.id);
    const studentIds = assignmentStudentIds(assignment);
    if (!studentIds.length) return { completed: 0, correct: 0, total: assignment?.taskIds?.length || 0, percent: 0, students: 0 };
    const values = studentIds.map((id) => assignmentProgressForStudent(assignment, id));
    return {
      completed: values.reduce((sum, value) => sum + value.completed, 0),
      correct: values.reduce((sum, value) => sum + value.correct, 0),
      total: values.reduce((sum, value) => sum + value.total, 0),
      percent: Math.round(values.reduce((sum, value) => sum + value.percent, 0) / values.length),
      students: studentIds.length
    };
  }

  function homeworkReviewForStudent(assignment, studentId = user?.id) {
    const review = assignment?.reviews?.[studentId];
    return review && typeof review === "object" ? review : null;
  }

  function assignmentAttemptsForStudent(assignment, studentId) {
    return auth?.homeworkAttemptsFor?.(assignment, studentId) || [];
  }

  function assignmentSubmissionForStudent(assignment, studentId) {
    const progress = assignmentProgressForStudent(assignment, studentId);
    const attempts = assignmentAttemptsForStudent(assignment, studentId);
    const latestByTask = new Map();
    attempts.forEach((attempt) => {
      const id = String(attempt.taskId || "");
      if (id && !latestByTask.has(id)) latestByTask.set(id, attempt);
    });
    const latestAttempts = Array.from(latestByTask.values());
    const pendingManual = latestAttempts.filter((attempt) => attempt.correct === null).length;
    const review = homeworkReviewForStudent(assignment, studentId);
    const submittedAt = assignment?.submissions?.[studentId]?.submittedAt || "";
    const started = Boolean(submittedAt) || progress.completed > 0 || latestAttempts.length > 0;
    const ready = Boolean(review) || Boolean(submittedAt);
    const state = review
      ? { key: "checked", label: "Проверено" }
      : ready
        ? { key: "ready", label: "Ждёт проверки" }
        : started
          ? { key: "progress", label: "В работе" }
          : { key: "new", label: "Не начато" };
    return { progress, attempts, latestAttempts, pendingManual, review, submittedAt, started, ready, state };
  }

  function assignmentStudentSubmissions(assignment) {
    return assignmentStudentIds(assignment).map((studentId) => ({
      studentId,
      student: studentById(studentId),
      ...assignmentSubmissionForStudent(assignment, studentId)
    }));
  }

  function homeworkScoreText(review) {
    if (!review) return "";
    return `${Number(review.points || 0)} из ${Number(review.maxPoints || 0)} баллов`;
  }

  function formatDeadline(value) {
    if (!value) return "без срока";
    const date = fromDateKey(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  }

  function formatTaskCount(value) {
    const count = Number(value || 0);
    const mod100 = count % 100;
    const mod10 = count % 10;
    const word = mod100 >= 11 && mod100 <= 14 ? "заданий" : (mod10 === 1 ? "задание" : (mod10 >= 2 && mod10 <= 4 ? "задания" : "заданий"));
    return `${count.toLocaleString("ru-RU")} ${word}`;
  }

  function homeworkDeadlineState(value) {
    if (!value) return { className: "", label: "Без срока" };
    const due = fromDateKey(value);
    const current = fromDateKey(toDateKey(today));
    const days = Math.round((due.getTime() - current.getTime()) / 86400000);
    if (days < 0) return { className: "is-overdue", label: `Срок прошёл ${formatDeadline(value)}` };
    if (days === 0) return { className: "is-today", label: "Сдать сегодня" };
    if (days === 1) return { className: "is-soon", label: "Сдать завтра" };
    return { className: "", label: `До ${formatDeadline(value)}` };
  }

  function updateCourseMeta(course) {
    const meta = $("#studentCourseViewMeta");
    if (!course || !meta) return;
    const assignment = activeHomeworkAssignment();
    if (assignment && assignment.courseSlug === course.slug) {
      const progress = assignmentProgressForStudent(assignment, user?.id);
      const progressCopy = isTeacher ? "режим просмотра назначения" : `${progress.completed} из ${progress.total} выполнено`;
      meta.textContent = `Домашняя работа · ${formatTaskCount(assignment.taskIds.length)} · ${progressCopy} · ${homeworkDeadlineState(assignment.dueDate).label}`;
      return;
    }
    const total = courseTasks(course).length || course.tests || 0;
    meta.textContent = `${formatTaskCount(total)} · ${courseProgress(course)}% решено верно`;
  }

  function courseProgress(course) {
    try {
      const key = auth ? auth.progressKey(course.slug) : `tochka-course-${course.slug}`;
      const saved = JSON.parse(localStorage.getItem(key)) || {};
      const ids = new Set(courseTasks(course).map((task) => typeof task === "string" ? task : task.id).filter(Boolean));
      const correct = Array.isArray(saved.correctTasks) ? saved.correctTasks.filter((id) => ids.has(id)).length : 0;
      return ids.size ? Math.round((correct / ids.size) * 100) : 0;
    } catch (_) {
      return 0;
    }
  }

  function normalizeCourseTitle(course) {
    const title = course?.title || course?.shortTitle || "Курс ОГЭ";
    return title
      .replace("ОГЭ №1–5: практико-ориентированный блок", "Первые пять заданий")
      .replace("Алгебра ОГЭ 2026 от А до Я", "Алгебра")
      .replace("Геометрия ОГЭ 2026 от А до Я", "Геометрия")
      .replace("Тренировочные варианты ОГЭ: полный формат", "Полные варианты")
      .replace("Экспресс-подготовка ОГЭ 2026", "Экспресс-подготовка");
  }

  function courseSlugFromHref(href) {
    const match = String(href || "").match(/courses\/([^/]+)\/index\.html/i);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function openCourseInCabinet(slugOrHref, options = {}) {
    const slug = courseSlugFromHref(slugOrHref) || String(slugOrHref || "");
    const course = courseBySlug(slug);
    if (!course) return false;
    const requestedTaskId = options.taskId || new URL(slugOrHref, location.href).searchParams.get("task");
    const assigned = options.assignmentId && homeworkAssignmentsForUser().some(item => item.id === options.assignmentId && item.courseSlug === slug);
    if (options.assignmentId && !assigned) return false;
    const requestedAssignment = options.assignmentId && homeworkAssignmentsForUser().find(item => item.id === options.assignmentId);
    if (!isTeacher && requestedAssignment?.season && !requestedAssignment.submissions?.[user?.id] && !window.TochkaSeason?.canStart(requestedAssignment, user?.id)) {
      window.TochkaTeacherWorkspace?.notify(window.TochkaSeason?.blockedReason(requestedAssignment, user?.id) || "Обновите страницу, чтобы загрузить сезон.");
      return false;
    }
    if (!isTeacher && !availableCourses.some(item => item.slug === slug) && !assigned) return false;
    const activePanel = $(".student-tab-panel.is-active");
    if (activePanel?.dataset.studentPanel && activePanel.dataset.studentPanel !== "course") {
      courseReturnTab = activePanel.dataset.studentPanel;
    }
    if (options.returnTab) courseReturnTab = options.returnTab;
    if (options.assignmentId !== undefined) activeHomeworkAssignmentId = String(options.assignmentId || "");
    else activeHomeworkAssignmentId = "";
    if (activeHomeworkAssignmentId) {
      const assignment = activeHomeworkAssignment();
      const attempted = new Set(assignmentAttemptsForStudent(assignment, user?.id).map(item => String(item.taskId)));
      const firstPending = assignmentTasks(assignment).findIndex(task => !attempted.has(String(task.id)));
      homeworkTaskIndex = Math.max(0, firstPending);
      if (Number.isInteger(options.homeworkTaskIndex)) homeworkTaskIndex = Math.max(0, Math.min(options.homeworkTaskIndex, assignmentTasks(assignment).length - 1));
    }
    if (activeCourseSlug !== course.slug) {
      homeworkTaskSelection.clear();
      activeCourseGroup = "";
      activeCourseNumber = "";
      activeTrialVariant = "variant_1";
    }
    const title = $("#studentCourseViewTitle");
    $("#courseViewKind").textContent = activeHomeworkAssignmentId ? "Домашнее задание" : "Курс";
    const meta = $("#studentCourseViewMeta");
    activeCourseSlug = course.slug;
    const requestedTask = requestedTaskId && visibleCourseTasks(course).find(task => String(task.id) === String(requestedTaskId));
    linkedTaskId = requestedTask?.id || "";
    if (requestedTask) {
      activeCourseGroup = taskGroupKey(requestedTask);
      activeCourseNumber = String(taskNumber(requestedTask));
      if (requestedTask.variant_id) activeTrialVariant = requestedTask.variant_id;
      if (isPracticalCourse(course)) {
        activePracticalTopic = taskTopic(requestedTask);
        expandedPracticalTopic = activePracticalTopic;
        activePracticalNumber = practicalNumber(requestedTask);
      }
    }
    if (title) title.textContent = normalizeCourseTitle(course);
    if (meta) updateCourseMeta(course);
    renderCourseTaskView(course);
    switchTab("course");
    window.scrollTo({ top: 0, behavior: "instant" });
    if (requestedTask) requestAnimationFrame(() => {
      const card = $$("[data-course-task-id]").find(node => node.dataset.courseTaskId === String(requestedTask.id));
      if (!card) return;
      card.classList.add("is-linked-task");
      card.setAttribute("tabindex", "-1");
      card.scrollIntoView({ block: "start", behavior: "instant" });
      card.focus({ preventScroll: true });
    });
    saveAppState({ tab: "course", courseSlug: course.slug, courseReturnTab, homeworkAssignmentId: activeHomeworkAssignmentId });
    return true;
  }

  function taskNumber(task) {
    return task?.oge_number || task?.ogeNumber || task?.number || task?.examNumber || "—";
  }

  function taskTopic(task) {
    return task?.topic || task?.subtopic || task?.lesson || task?.module || "Без темы";
  }

  function taskGroupKey(task) {
    return `${taskNumber(task)}::${taskTopic(task)}`;
  }

  function courseTaskGroups(course) {
    const map = new Map();
    visibleCourseTasks(course).forEach((task) => {
      const key = taskGroupKey(task);
      if (!map.has(key)) {
        map.set(key, { key, number: taskNumber(task), topic: taskTopic(task), tasks: [] });
      }
      map.get(key).tasks.push(task);
    });
    return Array.from(map.values()).sort((a, b) => Number(a.number) - Number(b.number) || a.topic.localeCompare(b.topic, "ru", { numeric: true }));
  }

  const fallbackCourseNumberTitles = {
    6: "Числа и вычисления",
    7: "Координатная прямая",
    8: "Степени и корни",
    9: "Уравнения",
    10: "Вероятность",
    11: "Графики функций",
    12: "Формулы и выражения",
    13: "Неравенства",
    14: "Прогрессии",
    20: "Алгебра второй части",
    21: "Текстовые задачи",
    22: "Функции второй части"
  };

  const courseNumberTitles = window.OGE_ALGEBRA_NUMBER_TITLES || fallbackCourseNumberTitles;
  const algebraTopicTitles = window.OGE_ALGEBRA_TOPIC_TITLES || {};

  function topicPrototypeNumber(topic, fallback = 0) {
    const match = String(topic || "").match(/прототип\s*(\d+)/i);
    return Number(match?.[1]) || Number(fallback) || 0;
  }

  function algebraTopicDisplay(group, index) {
    if (activeCourseSlug.startsWith("ege-")) return { title: group.topic, detail: "", prototype: index + 1 };
    const prototype = topicPrototypeNumber(group?.topic, index + 1);
    const sourceTitle = String(group?.topic || "Тема").replace(/\s*·\s*прототип\s*\d+\s*$/i, "").trim();
    const number = Number(group?.number);
    const resolvedPrototype = prototype || index + 1;
    const title = algebraTopicTitles?.[number]?.[resolvedPrototype] || sourceTitle || "Подраздел";
    return { title, detail: sourceTitle, prototype: resolvedPrototype };
  }

  function courseNumberSections(course) {
    const sections = new Map();
    courseTaskGroups(course).forEach((group) => {
      const key = String(group.number);
      if (!sections.has(key)) sections.set(key, { number: key, groups: [], tasks: [] });
      const section = sections.get(key);
      section.groups.push(group);
      section.tasks.push(...group.tasks);
    });
    return Array.from(sections.values())
      .sort((a, b) => Number(a.number) - Number(b.number))
      .map((section) => ({
        ...section,
        groups: section.groups.sort((a, b) => topicPrototypeNumber(a.topic) - topicPrototypeNumber(b.topic) || a.topic.localeCompare(b.topic, "ru", { numeric: true }))
      }));
  }

  function isPracticalCourse(course) {
    return course?.slug === "oge-1-5-2026";
  }

  function practicalStateKey(course) {
    return `tochka-practical-state-${course?.slug || "course"}`;
  }

  function practicalScrollKey(course) {
    return `tochka-practical-scroll-${course?.slug || "course"}`;
  }

  function practicalNumber(task) {
    const number = String(taskNumber(task)).replace(/[^\d]/g, "");
    return ["1", "2", "3", "4", "5"].includes(number) ? number : "";
  }

  function practicalNumberIsValid(value) {
    return String(value) === "set" || ["1", "2", "3", "4", "5"].includes(String(value));
  }

  function practicalTopicGroups(course) {
    const map = new Map();
    visibleCourseTasks(course).forEach((task) => {
      const number = practicalNumber(task);
      if (!number) return;
      const topic = taskTopic(task);
      if (!map.has(topic)) {
        map.set(topic, { key: topic, topic, total: 0, numbers: new Map(), tasks: [], seen: new Set() });
      }
      const group = map.get(topic);
      const id = task?.id || `${topic}-${number}-${group.total}`;
      if (group.seen.has(id)) return;
      group.seen.add(id);
      group.total += 1;
      group.tasks.push(task);
      if (!group.numbers.has(number)) group.numbers.set(number, []);
      group.numbers.get(number).push(task);
    });
    return Array.from(map.values()).map((group) => {
      group.seen = null;
      return group;
    });
  }

  function restorePracticalState(course, groups) {
    if (!groups.length) return;
    try {
      const saved = JSON.parse(localStorage.getItem(practicalStateKey(course))) || {};
      const shouldRestoreSaved = !activePracticalTopic;
      if (shouldRestoreSaved) {
        if (groups.some((group) => group.key === saved.topic)) {
          activePracticalTopic = saved.topic;
        }
        if (groups.some((group) => group.key === saved.expanded)) {
          expandedPracticalTopic = saved.expanded;
        }
        if (practicalNumberIsValid(saved.number)) {
          activePracticalNumber = String(saved.number);
        }
      }
    } catch (_) {}

    const selectedTopic = groups.find((group) => group.key === activePracticalTopic) || groups[0];
    activePracticalTopic = selectedTopic.key;
    if (!expandedPracticalTopic) expandedPracticalTopic = selectedTopic.key;
    if (activePracticalNumber !== "set" && !selectedTopic.numbers.has(activePracticalNumber)) {
      activePracticalNumber = ["1", "2", "3", "4", "5"].find((number) => selectedTopic.numbers.has(number)) || "1";
    }
  }

  function savePracticalState(course) {
    try {
      localStorage.setItem(practicalStateKey(course), JSON.stringify({
        expanded: expandedPracticalTopic,
        topic: activePracticalTopic,
        number: activePracticalNumber
      }));
    } catch (_) {}
  }

  function savePracticalScroll(course) {
    if (!isPracticalCourse(course)) return;
    try {
      const node = $(".student-course-groups");
      if (node) localStorage.setItem(practicalScrollKey(course), String(node.scrollTop || 0));
    } catch (_) {}
  }

  function captureCourseScroll() {
    const workspace = $(".student-workspace");
    const groups = $(".student-course-groups");
    const feed = $(".student-course-task-feed");
    const scroller = document.scrollingElement || document.documentElement;
    return {
      windowX: window.scrollX || 0,
      windowY: window.scrollY || 0,
      documentTop: scroller?.scrollTop || 0,
      workspaceTop: workspace?.scrollTop || 0,
      groupsTop: groups?.scrollTop || 0,
      feedTop: feed?.scrollTop || 0
    };
  }

  function restoreCourseScroll(snapshot, options = {}) {
    if (!snapshot) return;
    const apply = () => {
      const scroller = document.scrollingElement || document.documentElement;
      const workspace = $(".student-workspace");
      const groups = $(".student-course-groups");
      const feed = $(".student-course-task-feed");
      if (scroller) scroller.scrollTop = snapshot.documentTop || 0;
      if (workspace) workspace.scrollTop = snapshot.workspaceTop || 0;
      if (groups) groups.scrollTop = snapshot.groupsTop || 0;
      if (options.keepFeed && feed) feed.scrollTop = snapshot.feedTop || 0;
      window.scrollTo(snapshot.windowX || 0, snapshot.windowY || 0);
    };
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(apply);
    });
  }

  function formatTaskText(value) {
    return escapeHtml(value || "Условие хранится в изображении задания.").replace(/\n{2,}/g, "<br><br>").replace(/\n/g, "<br>");
  }

  function cleanPracticalTaskText(value) {
    return String(value || "")
      .replace(/([А-Яа-яЁё])-\s*\n\s*([а-яё])/g, "$1$2")
      .replace(/\s*\n\s*/g, " ")
      .replace(/^\s*(?:Задание\s*)?\d+(?:[.,]\d+)?[.)]?\s*/i, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function normalizePracticalCopy(value) {
    return String(value || "")
      .replace(/([А-Яа-яЁё])[-‐]\s*\n\s*([а-яё])/g, "$1$2")
      .replace(/\(cid:\d+\)/g, " • ")
      .replace(/[\u25a0-\u25a3\ufffd]/g, "")
      .replace(/\s*\n\s*/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function readablePracticalParagraphs(value) {
    const copy = normalizePracticalCopy(value);
    if (!copy) return "";
    const sentences = copy.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [copy];
    const paragraphs = [];
    let current = "";
    sentences.forEach((sentence) => {
      const next = sentence.trim();
      if (!next) return;
      if (current && current.length + next.length > 460) {
        paragraphs.push(current);
        current = next;
      } else {
        current = `${current} ${next}`.trim();
      }
    });
    if (current) paragraphs.push(current);
    return paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph).replace(/ • /g, "<br>• ")}</p>`).join("");
  }

  function practicalMatchingDefinition(task, copy) {
    if (String(practicalNumber(task)) !== "1") return null;
    const topic = taskTopic(task);
    const patterns = {
      "Маршруты": { row: "Населённые пункты", answer: "Цифры" },
      "План местности": { row: "Деревни", answer: "Цифры" },
      "Дачный участок": { row: "Объекты", answer: "Цифры" },
      "Квартира": { row: "Объекты", answer: "Цифры" },
      "Тарифы": { row: "Мобильный интернет", answer: "Номер месяца" },
      "Печь для бани": { row: "Масса, кг", answer: "Номер печи" }
    };
    let definition = patterns[topic];
    if (topic === "Тарифы" && /Исходящие вызовы\s+.+?Номер месяца/i.test(copy)) {
      definition = { row: "Исходящие вызовы", answer: "Номер месяца" };
    }
    if (topic === "Печь для бани" && /Стоимость,\s*руб\./i.test(copy)) {
      definition = { row: "Стоимость, руб.", answer: "Номер печи" };
    } else if (topic === "Печь для бани" && /Объём\s*\(куб\.\s*м\)/i.test(copy)) {
      definition = { row: "Объём (куб. м)", answer: "Номер печи" };
    }
    if (!definition) return null;
    const expression = new RegExp(`${definition.row.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(.+?)\\s+${definition.answer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\b|$)`, "i");
    const match = copy.match(expression);
    if (!match) return null;
    const rawItems = match[1].trim();
    let items = [];
    if (topic === "Тарифы") {
      items = rawItems.match(/\d+(?:[.,]\d+)?\s*(?:Гб|мин\.?)/gi) || [];
    } else if (topic === "Печь для бани") {
      items = definition.row.startsWith("Стоимость")
        ? rawItems.match(/\d{1,2}\s\d{3}/g) || []
        : rawItems.match(/\d+(?:[.,]\d+)?/g) || [];
    } else if (["Маршруты", "План местности"].includes(topic)) {
      items = rawItems.split(/\s+/).filter(Boolean);
    } else {
      const knownObjects = [
        "застеклённая лоджия", "жилой дом", "детская комната", "ванная комната",
        "коридор", "кладовая", "спальня", "гостиная", "кухня", "санузел", "лоджия",
        "летняя беседка", "цветник", "беседка", "мангал", "гараж", "теплица",
        "сарай", "огород", "баня", "ели", "дом"
      ];
      items = knownObjects
        .map((label) => ({ label, index: rawItems.toLowerCase().indexOf(label) }))
        .filter((item) => item.index >= 0)
        .sort((a, b) => a.index - b.index)
        .map((item) => item.label);
    }
    if (items.length < 2) return null;
    return { ...definition, items, matchedText: match[0] };
  }

  function renderPracticalMatchingTable(definition) {
    return `
      <div class="practical-table-wrap">
        <table class="practical-data-table practical-matching-table">
          <thead><tr><th>${escapeHtml(definition.row)}</th>${definition.items.map((item) => `<th>${escapeHtml(item)}</th>`).join("")}</tr></thead>
          <tbody><tr><th>${escapeHtml(definition.answer)}</th>${definition.items.map(() => "<td></td>").join("")}</tr></tbody>
        </table>
      </div>`;
  }

  function practicalStoveContext(copy) {
    const normalized = normalizePracticalCopy(copy);
    const rowPattern = /(дровяная|электрическая)\s+(\d+(?:[.,]\d+)?\s*[–-]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s+(\d+)\s+(\d{1,2}\s\d{3})/gi;
    const rows = [];
    let match;
    let tableEnd = 0;
    while ((match = rowPattern.exec(normalized))) {
      rows.push([match[1], match[2], match[3], match[4]]);
      tableEnd = rowPattern.lastIndex;
    }
    if (rows.length < 2 && /характеристики тр[её]х печей/i.test(normalized)) {
      rows.push(
        ["дровяная", "8 – 12", "40", "18 000"],
        ["дровяная", "10 – 16", "48", "19 500"],
        ["электрическая", "9 – 15,5", "15", "15 000"]
      );
    }
    if (rows.length < 2) return null;
    const tableStart = normalized.search(/Номер печи\s+Тип/i);
    const cleanCopy = tableStart >= 0 ? `${normalized.slice(0, tableStart)} ${normalized.slice(tableEnd)}`.trim() : normalized;
    return {
      copy: cleanCopy,
      html: `
        <div class="practical-table-wrap">
          <table class="practical-data-table">
            <thead><tr><th>Номер печи</th><th>Тип</th><th>Объём помещения, м³</th><th>Масса, кг</th><th>Стоимость, руб.</th></tr></thead>
            <tbody>${rows.map((row, index) => `<tr><td>${index + 1}</td>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
          </table>
        </div>`
    };
  }

  function practicalTireTable(copy) {
    const lines = String(copy || "")
      .replace(/([А-Яа-яЁё])[-‐]\s*\n\s*([а-яё])/g, "$1$2")
      .split(/\n+/)
      .map((line) => line.replace(/\s{2,}/g, " ").trim())
      .filter(Boolean);
    const headerIndex = lines.findIndex((line) => /Ширина шины\s*\(мм\)/i.test(line));
    if (headerIndex < 0) return null;
    const discSizes = (lines[headerIndex].match(/\b(?:1[3-9]|20)\b/g) || []).slice(0, 8);
    if (discSizes.length < 2) return null;
    const rowPattern = /\d{3}\/\d{2}(?:\s*;\s*\d{3}\/\d{2})*|[—–-]/g;
    const rows = [];
    let questionIndex = lines.length;
    let buffer = "";
    for (let index = headerIndex + 1; index < lines.length; index += 1) {
      if (/^Шины какой/i.test(lines[index])) {
        questionIndex = index;
        break;
      }
      buffer = `${buffer} ${lines[index]}`.trim();
      const cells = buffer.match(rowPattern) || [];
      if (cells.length < discSizes.length) continue;
      const normalizedCells = cells.slice(0, discSizes.length).map((cell) => cell.replace(/\s*;\s*/g, "; "));
      const width = normalizedCells.find((cell) => /\d{3}\//.test(cell))?.match(/\d{3}/)?.[0] || "";
      if (width) rows.push({ width, cells: normalizedCells });
      buffer = "";
    }
    if (!rows.length) return null;
    const tableIntroIndex = Math.max(0, lines.findIndex((line, index) => index <= headerIndex && /Диаметр диска/i.test(line)));
    const introEnd = tableIntroIndex > 0 ? tableIntroIndex : headerIndex;
    const before = lines.slice(0, introEnd).join(" ");
    const after = lines.slice(questionIndex).join(" ");
    return {
      before,
      after,
      html: `
        <div class="practical-table-wrap">
          <table class="practical-data-table practical-tire-table">
            <thead><tr><th>Ширина шины, мм</th>${discSizes.map((size) => `<th>Диск ${escapeHtml(size)}″</th>`).join("")}</tr></thead>
            <tbody>${rows.map((row) => `<tr><th>${escapeHtml(row.width)}</th>${row.cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
          </table>
        </div>`
    };
  }

  function practicalSourceLines(copy) {
    return String(copy || "")
      .replace(/([А-Яа-яЁё])[-‐]\s*\n\s*([а-яё])/g, "$1$2")
      .split(/\n+/)
      .map((line) => line.replace(/\s{2,}/g, " ").trim())
      .filter((line) => line && !/^×(?:\s+×)*$/.test(line) && line !== "·");
  }

  function practicalHtmlTable(headers, rows, className = "") {
    return `
      <div class="practical-table-wrap">
        <table class="practical-data-table ${escapeHtml(className)}">
          <thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead>
          <tbody>${rows.map((row) => `<tr>${row.map((cell, index) => index === 0 ? `<th>${escapeHtml(cell)}</th>` : `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>`;
  }

  function practicalGroceryTable(copy) {
    const lines = practicalSourceLines(copy);
    const headerIndex = lines.findIndex((line) => /^Продукт\s+/i.test(line));
    if (headerIndex < 0) return null;
    const headers = lines[headerIndex].split(/\s+/).slice(1);
    if (headers.length !== 4) return null;
    const rows = [];
    let index = headerIndex + 1;
    for (; index < lines.length; index += 1) {
      const match = lines[index].match(/^(.*?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/);
      if (!match) break;
      rows.push([match[1], match[2], match[3], match[4], match[5]]);
    }
    if (rows.length < 2) return null;
    return {
      before: lines.slice(0, headerIndex).join(" "),
      after: lines.slice(index).join(" "),
      html: practicalHtmlTable(["Продукт", ...headers], rows, "practical-grocery-table")
    };
  }

  function practicalHeatingTable(copy) {
    const lines = practicalSourceLines(copy);
    const headerIndex = lines.findIndex((line) => /^Тип\s+Стоимость/i.test(line));
    const firstRow = lines.findIndex((line) => /^(Газовое|Электрическое)\s+/i.test(line));
    if (headerIndex < 0 || firstRow < 0) return null;
    const rows = [];
    let index = firstRow;
    for (; index < lines.length; index += 1) {
      const match = lines[index].match(/^(Газовое|Электрическое)\s+(\d[\d ]*\sруб\.)\s+(\d[\d ]*\sруб\.)\s+(\d+(?:[.,]\d+)?\s*(?:м3\/ч|кВт))\s+(.+)$/i);
      if (!match) break;
      rows.push([match[1], match[2], match[3], match[4], match[5]]);
    }
    if (rows.length < 2) return null;
    return {
      before: lines.slice(0, headerIndex).join(" "),
      after: lines.slice(index).join(" "),
      html: practicalHtmlTable(["Тип отопления", "Оборудование", "Монтаж", "Средний расход", "Стоимость энергии"], rows, "practical-heating-table")
    };
  }

  function practicalWasherTable(copy) {
    const lines = practicalSourceLines(copy);
    const headerIndex = lines.findIndex((line) => /^Модель\s+/i.test(line));
    const firstRow = lines.findIndex((line) => /^[А-ЯЁ]\s+\d/i.test(line));
    if (headerIndex < 0 || firstRow < 0) return null;
    const rows = [];
    let index = firstRow;
    for (; index < lines.length; index += 1) {
      const match = lines[index].match(/^([А-ЯЁ])\s+(\d+(?:[.,]\d+)?)\s+(верт\.|фронт\.)\s+(\d[\d ]*)\s+(\d+)\s+(бесплатно|\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/i);
      if (!match) break;
      rows.push(match.slice(1));
    }
    if (rows.length < 3) return null;
    return {
      before: lines.slice(0, headerIndex).join(" "),
      after: lines.slice(index).join(" "),
      html: practicalHtmlTable(["Модель", "Вместимость, кг", "Загрузка", "Цена, руб.", "Подключение, руб.", "Доставка, %", "Высота, см", "Ширина, см", "Глубина, см"], rows, "practical-wide-table")
    };
  }

  function practicalInternetPlansTable(copy) {
    const lines = practicalSourceLines(copy);
    const headerIndex = lines.findIndex((line) => /^Тарифный план\s+/i.test(line));
    const questionIndex = lines.findIndex((line, index) => index > headerIndex && /^(Абонент предполагает|Сколько рублей)/i.test(line));
    if (headerIndex < 0 || questionIndex < 0) return null;

    const tableText = lines.slice(headerIndex + 1, questionIndex).join(" ");
    const rowPattern = /«([^»]+)»\s+(Нет|\d[\d ]*\sруб\.\sза\s\d+\sМб)\s+(\d+(?:[.,]\d+)?\sруб\.\sза\s1\sМб(?:\sсверх)?)/gi;
    const rows = [];
    let match;
    while ((match = rowPattern.exec(tableText))) {
      const plan = match[1];
      const subscription = match[2] === "Нет" ? "Нет" : `${match[2]} трафика в месяц`;
      const traffic = /сверх$/i.test(match[3]) ? `${match[3]} ${plan} Мб` : match[3];
      rows.push([`«${plan}»`, subscription, traffic]);
    }
    if (rows.length < 3) return null;
    return {
      before: lines.slice(0, headerIndex).join(" "),
      after: lines.slice(questionIndex).join(" "),
      html: practicalHtmlTable(["Тарифный план", "Абонентская плата", "Плата за трафик"], rows, "practical-tariff-table")
    };
  }

  function practicalTariffTable(copy) {
    const lines = practicalSourceLines(copy);
    const labels = [
      "Стоимость перехода на тариф", "Абонентская плата в месяц", "пакет исходящих вызовов",
      "пакет мобильного интернета", "пакет SMS", "входящие вызовы", "исходящие вызовы*",
      "мобильный интернет (пакет)", "SMS"
    ];
    const rows = [];
    let firstIndex = -1;
    let lastIndex = -1;
    lines.forEach((line, index) => {
      const label = labels.find((item) => line.toLowerCase().startsWith(item.toLowerCase()));
      if (!label) return;
      const value = line.slice(label.length).trim();
      if (!value) return;
      if (firstIndex < 0) firstIndex = index;
      lastIndex = index;
      rows.push([label.replace(/\*$/, ""), value]);
    });
    if (rows.length < 5) return practicalInternetPlansTable(copy);
    return {
      before: lines.slice(0, firstIndex).filter((line) => !/^(В абонентскую плату|После расходования)/i.test(line)).join(" "),
      after: lines.slice(lastIndex + 1).join(" "),
      html: practicalHtmlTable(["Условие тарифа", "Значение"], rows, "practical-tariff-table")
    };
  }

  function practicalSpecialTable(task, copy) {
    if (String(practicalNumber(task)) !== "5") return null;
    const topic = taskTopic(task);
    if (topic === "Маршруты") return practicalGroceryTable(copy);
    if (topic === "Дачный участок") return practicalHeatingTable(copy);
    if (topic === "Квартира") return practicalWasherTable(copy);
    if (topic === "Тарифы") return practicalTariffTable(copy);
    return null;
  }

  function renderStructuredPracticalCopy(task, value, role = "task") {
    const normalized = normalizePracticalCopy(value);
    if (!normalized) return "";
    if (role === "context" && taskTopic(task) === "Печь для бани") {
      const stove = practicalStoveContext(value);
      if (stove) return `<div class="practical-readable-copy">${readablePracticalParagraphs(stove.copy)}${stove.html}</div>`;
    }
    if (role === "task" && taskTopic(task) === "Шины") {
      const tire = practicalTireTable(value);
      if (tire) return `<div class="practical-readable-copy">${readablePracticalParagraphs(tire.before)}${tire.html}${readablePracticalParagraphs(tire.after)}</div>`;
    }
    if (role === "task") {
      const special = practicalSpecialTable(task, value);
      if (special) return `<div class="practical-readable-copy">${readablePracticalParagraphs(special.before)}${special.html}${readablePracticalParagraphs(special.after)}</div>`;
    }
    const matching = role === "task" ? practicalMatchingDefinition(task, normalized) : null;
    if (matching) {
      const copyWithoutTable = normalized.replace(matching.matchedText, "").trim();
      return `<div class="practical-readable-copy">${readablePracticalParagraphs(copyWithoutTable)}${renderPracticalMatchingTable(matching)}</div>`;
    }
    return `<div class="practical-readable-copy">${readablePracticalParagraphs(normalized)}</div>`;
  }

  function practicalContextImage(task) {
    const flow = Array.isArray(task?.context_flow) ? task.context_flow : [];
    const fromFlow = flow.find((block) => block?.type === "image" && block.src)?.src;
    if (fromFlow) return fromFlow;
    const images = Array.isArray(task?.images) ? task.images : [];
    return images.find((src) => /(?:^|[_-])context(?:[_\-.]|$)/i.test(String(src))) || "";
  }

  function practicalSchemeSrc(task) {
    const topic = taskTopic(task);
    if (topic === "Листы бумаги") {
      const source = practicalContextImage(task);
      return source
        ? source.replace("assets/bank_v3/crops/", "assets/bank_v3/scheme_crops/")
        : "assets/bank_v3/scheme_crops/bankv3_context_0_5.png";
    }
    if (!["Маршруты", "План местности", "Дачный участок", "Квартира", "Тарифы"].includes(topic)) return "";
    return practicalContextImage(task).replace("assets/bank_v3/crops/", "assets/bank_v3/scheme_crops/");
  }

  function practicalTaskSchemeSrc(task) {
    const source = (Array.isArray(task?.task_flow) ? task.task_flow : []).find((block) => block?.type === "image" && block.src)?.src || "";
    return source.replace("/crops/", "/scheme_crops/");
  }

  function renderPracticalContext(task) {
    if (taskTopic(task) === "Шины") return renderTireContextFlow(task);
    const copy = renderStructuredPracticalCopy(task, task?.context_text || "", "context");
    const scheme = practicalSchemeSrc(task);
    if (!copy && !scheme) return "";
    return `
      <section class="student-practical-context">
        <div class="student-practical-context-head"><span>Условие к заданиям 1–5</span><b>Прочитайте текст и рассмотрите схему</b></div>
        ${copy}
        ${scheme ? `<figure class="student-practical-scheme"><img src="${escapeHtml(scheme)}" alt="Схема к заданиям ${escapeHtml(taskTopic(task))}" loading="lazy"></figure>` : ""}
      </section>`;
  }

  function renderPracticalTaskContent(task) {
    const htmlBlock = (Array.isArray(task?.task_flow) ? task.task_flow : []).find((block) => block?.type === "html" && block.html);
    if (htmlBlock) return `<div class="student-course-task-html">${htmlBlock.html}</div>`;
    const text = task?.statement_md || task?.text || "";
    const scheme = practicalTaskSchemeSrc(task);
    return `
      ${scheme ? `<figure class="student-practical-scheme is-task-scheme"><img src="${escapeHtml(scheme)}" alt="Схема к заданию №${escapeHtml(taskNumber(task))}" loading="lazy"></figure>` : ""}
      ${renderStructuredPracticalCopy(task, text, "task")}`;
  }

  function isSecondPartTask(task) {
    return task.exam?.startsWith("ege-") ? Boolean(task.manual) : Number(taskNumber(task)) >= 20;
  }

  function formatMathText(value) {
    return String(value || "")
      .replace(/\\sqrt\s*\{([^}]+)\}/gi, "√$1")
      .replace(/√\s*\{([^}]+)\}/g, "√$1")
      .replace(/[−–—\uF02D]/g, "-")
      .replace(/\uF02B/g, "+")
      .replace(/\uF0A5/g, "∞")
      .replace(/\uF028/g, "(")
      .replace(/\uF029/g, ")")
      .replace(/\uF05B/g, "[")
      .replace(/\uF05D/g, "]")
      .replace(/\uF07B/g, "{")
      .replace(/\uF07D/g, "}")
      .replace(/\uF0C8/g, "∪")
      .replace(/(?:sqrt|корень)\s*\(?\s*(\d+(?:[.,]\d+)?)\s*\)?/gi, "√$1")
      .replace(/(?:sqrt|корень)\s*\(?\s*([a-zа-яё]\w*)\s*\)?/gi, "√$1")
      .replace(/(?:\binfinity\b|\binf\b|бесконечность)/gi, "∞")
      .replace(/(^|[^a-zа-я])oo(?=$|[^a-zа-я])/gi, "$1∞");
  }

  function normalizeAnswer(value) {
    return formatMathText(value)
      .trim()
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[−–—]/g, "-")
      .replace(/\s/g, "")
      .replace(/,/g, ".")
      .replace(/[₽%]/g, "");
  }

  function needsMathHelper(task) {
    const answer = String(task?.answer || "");
    return isSecondPartTask(task) || /[√∞\uF0A5]|sqrt|бесконеч/i.test(answer);
  }

  function mathHelperHtml(task) {
    if (!needsMathHelper(task)) return "";
    const keys = ["√", "−", "+", "±", "∞", "(", ")", "[", "]", ";", "∪", "/", "²"];
    const templates = [
      { label: "−∞", value: "−∞", back: 0 },
      { label: "+∞", value: "+∞", back: 0 },
      { label: "(−∞; …)", value: "(−∞;)", back: 1 },
      { label: "(…; +∞)", value: "(;+∞)", back: 4 },
      { label: "[…; …]", value: "[;]", back: 2 }
    ];
    return `<div class="math-answer-helper" data-dashboard-math-helper><button class="math-helper-toggle" type="button" data-dashboard-math-toggle aria-expanded="false"><span>Добавить математический знак</span><i>+</i></button><div class="math-helper-panel" data-dashboard-math-panel hidden><span>Математическая клавиатура</span><div class="math-keypad" aria-label="Математические символы">${keys.map((key) => `<button type="button" data-dashboard-math-insert="${escapeHtml(key)}">${escapeHtml(key)}</button>`).join("")}<button class="math-key-action" type="button" data-dashboard-math-action="backspace" aria-label="Удалить последний символ">⌫</button></div><div class="math-templates">${templates.map((item) => `<button type="button" data-dashboard-math-insert="${escapeHtml(item.value)}" data-cursor-back="${item.back}">${escapeHtml(item.label)}</button>`).join("")}</div><small>Можно писать <b>sqrt(13)</b>, <b>-inf</b> или нажимать кнопки.</small></div></div>`;
  }

  function solutionUploadHtml(task) {
    if (!isSecondPartTask(task)) return "";
    const attached = courseSolutionFiles.get(task.id);
    return `<div class="solution-upload${attached ? " has-file" : ""}"><label><input data-dashboard-solution-file="${escapeHtml(task.id)}" type="file" accept="image/*"><span>${attached ? "Фото приложено ✓" : "Приложить фото решения"}</span></label><small data-solution-name>${attached ? escapeHtml(attached.file.name) : "Приложите фото полного решения"}</small><img data-solution-preview alt="Фото решения" ${attached ? `src="${escapeHtml(attached.url)}"` : "hidden"}></div>`;
  }

  function readCourseProgressState(slug) {
    try {
      const key = auth ? auth.progressKey(slug) : `tochka-course-${slug}`;
      return JSON.parse(localStorage.getItem(key)) || {};
    } catch (_) {
      return {};
    }
  }

  function writeCourseProgressState(slug, state) {
    try {
      const key = auth ? auth.progressKey(slug) : `tochka-course-${slug}`;
      localStorage.setItem(key, JSON.stringify(state));
    } catch (_) {}
  }

  function courseTaskAttemptState(task, assignmentId = activeHomeworkAssignmentId) {
    if (!auth?.attemptState || !user) return { latest: null, used: 0, remaining: 3, correct: false, manual: false, locked: false };
    return auth.attemptState(activeCourseSlug, task.id, assignmentId || "", user.id);
  }

  function courseAttemptStatusText(state) {
    if (state.correct) return state.used > 1 ? `Верно со ${state.used}-й попытки` : "Верно с первой попытки";
    if (state.manual) return "Решение сохранено для преподавателя";
    if (state.used >= 3) return "Неверно · использованы все 3 проверки. Повторение закрыто";
    if (state.used > 0) return `Неверно · проверка ${state.used} из 3. Осталось ${state.remaining}`;
    return "Доступно 3 проверки";
  }

  async function recordCourseAttempt(task, value, status, correct, attachment) {
    if (!auth?.recordAttempt || !String(value || "").trim()) return;
    const previousXP = user?.role === "student" ? window.TochkaProgress?.model(user.id)?.totalXP : 0;
    await auth.recordAttempt({
      courseSlug: activeCourseSlug,
      assignmentId: activeHomeworkAssignmentId,
      taskId: task.id,
      ogeNumber: taskNumber(task),
      topic: taskTopic(task),
      value: String(value || "").trim(),
      correctAnswer: task.hideAnswerFromStudent ? "" : formatMathText(task.answer || ""),
      correct,
      status,
      source: "cabinet-course",
      attachmentName: attachment?.file?.name || "",
      attachmentDataUrl: attachment?.dataUrl || ""
    });
    if (user?.role === "student") {
      const totalXP = window.TochkaProgress?.model(user.id)?.totalXP || 0;
      window.dispatchEvent(new CustomEvent("tochka:learning-progress", { detail: { gainedXP: Math.max(0, totalXP - Number(previousXP || 0)), totalXP } }));
    }
    if (activeHomeworkAssignmentId) {
      renderHomework();
      renderHomeDashboard();
      renderGreeting();
      renderTeacherPanel();
      updateCourseMeta(courseBySlug(activeCourseSlug));
      refreshHomeworkRunner();
    }
  }

  function saveCourseResult(task, correct) {
    const state = readCourseProgressState(activeCourseSlug);
    const solved = new Set(Array.isArray(state.solvedTasks) ? state.solvedTasks : []);
    const correctSet = new Set(Array.isArray(state.correctTasks) ? state.correctTasks : []);
    solved.add(task.id);
    if (correct === true) correctSet.add(task.id);
    if (correct === false) correctSet.delete(task.id);
    writeCourseProgressState(activeCourseSlug, { ...state, solvedTasks: Array.from(solved), correctTasks: Array.from(correctSet) });
    const course = courseBySlug(activeCourseSlug);
    const meta = $("#studentCourseViewMeta");
    if (course && meta) {
      updateCourseMeta(course);
    }
    if (activeHomeworkAssignmentId) {
      renderHomework();
      renderHomeDashboard();
      renderGreeting();
      renderTeacherPanel();
    }
  }

  function renderTaskImages(task, index = 0, courseSlug = activeCourseSlug) {
    const rawImages = Array.isArray(task?.display_images) && task.display_images.length
      ? task.display_images
      : Array.isArray(task?.individual_images) && task.individual_images.length
      ? task.individual_images
      : Array.isArray(task?.images) ? task.images : [];
    const uniqueImages = Array.from(new Set(rawImages.filter(Boolean)));
    const imageSizeAttributes = (src) => {
      if (uniqueImages.length !== 1) return "";
      const importedPlanImage = String(src).includes("assets/ege/profile-planimetry-lesson-2/task-");
      const width = importedPlanImage ? 1280 : Number(task?.width || task?.image_width || 0);
      const height = importedPlanImage ? 668 : Number(task?.height || task?.image_height || 0);
      return width > 0 && height > 0 ? ` width="${Math.round(width)}" height="${Math.round(height)}"` : "";
    };
    const number = String(taskNumber(task)).replace(/[^\d]/g, "");
    const isContextImage = (src) => /(?:^|[_-])context(?:[_\-.]|$)/i.test(String(src));
    const visualLabel = (src, fallback = "Картинка задания") => {
      const value = String(src).toLowerCase();
      if (value.includes("table") || value.includes("tabl") || ["Печь для бани", "Листы бумаги", "Тарифы"].includes(taskTopic(task))) {
        return "Таблица";
      }
      if (value.includes("context") || value.includes("scheme") || value.includes("plan")) {
        return "Схема";
      }
      return fallback;
    };
    const isPracticalBlock = courseSlug === "oge-1-5-2026";
    if (isPracticalBlock) {
      const contextImages = activePracticalNumber === "set" && index > 0
        ? []
        : uniqueImages.filter(isContextImage).slice(0, 1);
      const taskImages = uniqueImages.filter((src) => !isContextImage(src));
      const images = [
        ...contextImages.map((src) => ({ src, label: visualLabel(src, "Схема"), className: "is-scheme" })),
        ...taskImages.map((src) => ({ src, label: visualLabel(src), className: "is-practical-task" }))
      ];
      return images.slice(0, 3).map((image) => `
        <figure class="${escapeHtml(image.className)}">
          <figcaption>${escapeHtml(image.label)}</figcaption>
          <a class="student-task-image-link" href="${escapeHtml(image.src)}" target="_blank" rel="noreferrer" aria-label="Открыть изображение задания крупно"><img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.label)} к заданию" loading="lazy"></a>
        </figure>`).join("");
    }
    const exactTaskImages = number
      ? uniqueImages.filter((src) => new RegExp(`(?:^|[_-])task[_-]?${number}(?:[_-]|\\.)`, "i").test(String(src)))
      : [];
    const contextImages = activePracticalNumber === "set" && index > 0
      ? []
      : uniqueImages.filter(isContextImage);
    const hasPracticalContext = Number(number) >= 1 && Number(number) <= 5 && contextImages.length;
    const images = hasPracticalContext && exactTaskImages.length
      ? [
          ...contextImages.slice(0, 1).map((src) => ({ src, label: "Схема", className: "is-scheme" })),
          ...exactTaskImages.map((src) => ({ src, label: "Задание", className: "is-practical-task" }))
        ]
      : (exactTaskImages.length ? exactTaskImages : uniqueImages.filter((src) => !isContextImage(src)))
          .map((src) => ({ src, label: "Задание", className: "" }));
    return images.slice(0, 3).map((image) => {
      const bankCropAttribute = activeCourseSlug === "oge-algebra-2026" && String(image.src).includes("assets/bank_v3/crops/") ? " data-bank-task-crop" : "";
      return `
      <figure class="${escapeHtml(image.className)}">
        <figcaption>${escapeHtml(image.label)}</figcaption>
        <a class="student-task-image-link" href="${escapeHtml(image.src)}" target="_blank" rel="noreferrer" aria-label="Открыть изображение задания крупно"><img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.label)} к заданию" loading="lazy"${imageSizeAttributes(image.src)}${bankCropAttribute}></a>
      </figure>`;
    }).join("");
  }

  function renderPracticalFlow(flow, fallbackLabel = "Текст", cleanText = true) {
    if (!Array.isArray(flow) || !flow.length) return "";
    return flow.map((block) => {
      if (block?.type === "image" && block.src) {
        const label = block.label || "Картинка";
        const bankCropAttribute = activeCourseSlug === "oge-algebra-2026" && String(block.src).includes("assets/bank_v3/crops/") ? " data-bank-task-crop" : "";
        return `
          <div class="student-course-task-images is-flow-image">
            <figure class="${escapeHtml(block.className || "is-practical-task")}">
              <figcaption>${escapeHtml(label)}</figcaption>
              <a class="student-task-image-link" href="${escapeHtml(block.src)}" target="_blank" rel="noreferrer" aria-label="Открыть изображение задания крупно"><img src="${escapeHtml(block.src)}" alt="${escapeHtml(label)} к заданию" loading="lazy"${bankCropAttribute}></a>
            </figure>
          </div>`;
      }
      if (block?.type === "text" && block.text) {
        const copy = block.preserve ? String(block.text || "").trim() : (cleanText ? cleanPracticalTaskText(block.text) : String(block.text || "").trim());
        return `
          <div class="student-course-task-text is-practical-copy ${block.role === "context" ? "is-context-copy" : ""}">
            <p>${formatTaskText(copy)}</p>
          </div>`;
      }
      if (block?.type === "html" && block.html) {
        return `
          <div class="student-course-task-html ${block.role === "context" ? "is-context-copy" : ""}">
            ${block.html}
          </div>`;
      }
      return "";
    }).join("");
  }

  function renderPracticalTaskCrop(task) {
    const flow = Array.isArray(task?.task_flow) ? task.task_flow : [];
    if (flow.some((block) => block?.type === "image" && block.src)) return "";
    const images = Array.isArray(task?.individual_images) && task.individual_images.length
      ? task.individual_images
      : Array.isArray(task?.images) ? task.images : [];
    const isContextImage = (src) => /(?:^|[_-])context(?:[_\-.]|$)/i.test(String(src));
    const src = task?.task_crop || images.find((image) => !isContextImage(image)) || "";
    if (!src) return "";
    const displaySrc = String(src).replace("assets/bank_v3/crops/", "assets/bank_v3/display_crops/");
    const copy = `${task?.statement_md || ""}\n${task?.text || ""}`;
    const label = /таблиц|Населённые пункты|Цифры|Марка|Диаметр|Ширина|Тариф|Номер листа|Масса|Стоимость|Объекты/i.test(copy)
      ? "Таблица из PDF"
      : "Фрагмент задания из PDF";
    return renderPracticalFlow([{ type: "image", src: displaySrc, label, className: "is-practical-task is-pdf-task" }], "Фрагмент задания", false);
  }

  function normalizeTireContextText(value) {
    return String(value || "")
      .replace(/([А-Яа-яЁё])-\s*\n\s*([а-яё])/g, "$1$2")
      .replace(/^\s*Рис\.\s*1\s*$/gmi, "")
      .replace(/^\s*[·•]?\s*Рис\.\s*2\s*$/gmi, "")
      .replace(/\s*\n\s*/g, " ")
      .replace(/[\u25a0-\u25a3\u25a1\ufffd]/g, "")
      .replace(/[𝑅𝐑]/g, "R")
      .replace(/[𝐵𝑩]/g, "B")
      .replace(/[𝐻𝑯]/g, "H")
      .replace(/[𝐷𝑫]/g, "D")
      .replace(/[𝑑𝒅]/g, "d")
      .replace(/\bRR(?=\d|\b)/g, "R")
      .replace(/\bR([BHD])\b/g, "$1")
      .replace(/\bRd\b/g, "d")
      .replace(/(^|\s)\/65\s*R15/g, "$1195/65 R15")
      .replace(/195\s+0,65/g, "195 · 0,65")
      .replace(/\bH\s*B\b/g, "H/B")
      .replace(/100\s*[·•.]?\s*H\/B/g, "100 · H/B")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function tireFigureSrc(contextSrc, figure) {
    const src = String(contextSrc || "");
    const name = src.split("/").pop()?.replace(/\.png$/i, "") || "";
    return name ? `assets/bank_v3/tire_figures/${name}_${figure}.png` : "";
  }

  function formatTireCopy(value) {
    const text = normalizeTireContextText(value)
      .replace(/\s+Для маркировки/g, "\n\nДля маркировки")
      .replace(/\s+Буква R означает/g, "\n\nБуква R означает")
      .replace(/\s+Завод производит/g, "\n\nЗавод производит");
    return text
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => `<p>${formatTaskText(part)}</p>`)
      .join("\n");
  }

  function renderTireContextFlow(task) {
    const flow = Array.isArray(task?.context_flow) ? task.context_flow : [];
    const contextImage = flow.find((block) => block?.type === "image" && block.src)?.src || "";
    const figureSources = [tireFigureSrc(contextImage, "fig1"), tireFigureSrc(contextImage, "fig2")].filter(Boolean);
    const text = task?.context_text || flow
      .filter((block) => block?.type === "text" && block.text)
      .map((block) => block.text)
      .join("\n\n");
    const figures = figureSources.map((src, index) => `
      <figure class="student-tire-figure">
        <img src="${escapeHtml(src)}" alt="Рисунок ${index + 1} к задачам про шины" loading="lazy">
        <figcaption>Рис. ${index + 1}</figcaption>
      </figure>`).join("");
    const fallbackImage = !figures && contextImage ? `
      <figure class="student-tire-table">
        <img src="${escapeHtml(contextImage)}" alt="Условие и схема к задачам про шины" loading="lazy">
      </figure>` : "";
    return `
      <section class="student-tire-context" aria-label="Контент к задачам про шины">
        <div class="student-tire-kicker">Контент к задачам: 1, 2, 3, 4, 5</div>
        <strong>Прочитайте внимательно текст и выполните задания 1–5.</strong>
        ${figures ? `<div class="student-tire-figures">${figures}</div>` : ""}
        ${text ? `<div class="student-tire-copy">${formatTireCopy(text)}</div>` : ""}
        ${fallbackImage ? `<div class="student-tire-tables">${fallbackImage}</div>` : ""}
      </section>`;
  }

  function sourceAnswerLink(task) {
    const ref = task.answer_reference;
    if (!ref || !/^assets\/bank_v[34]\/bank_math_oge_v[34]\.pdf$/.test(ref.pdf) || !Number.isInteger(ref.page)) return "";
    return `<a href="${escapeHtml(ref.pdf)}#page=${ref.page}" target="_blank" rel="noopener noreferrer">Ключ в PDF · №${escapeHtml(ref.number)}, стр. ${ref.page}</a>`;
  }

  function renderTaskSupport(task) {
    const parts = [];
    if (isTeacher && task.answer_source_only) parts.push(`<details class="student-task-help"><summary>Ответ в источнике</summary>${sourceAnswerLink(task)}</details>`);
    const theory = task?.theory;
    const theoryImages = Array.isArray(theory?.images) ? theory.images.slice(0, 2) : [];
    if (theory && (theory.text || theoryImages.length || theory.pdf_path)) {
      parts.push(`
        <details class="student-task-help">
          <summary>Теория и пример</summary>
          ${theoryImages.length ? `<div class="student-task-help-images">${theoryImages.map((src) => `<img src="${escapeHtml(src)}" alt="${escapeHtml(theory.title || "Теория")}" loading="lazy">`).join("")}</div>` : ""}
          ${theory.text ? `<p>${formatTaskText(theory.text)}</p>` : ""}
          ${theory.pdf_path ? `<a href="${escapeHtml(theory.pdf_path)}" target="_blank" rel="noreferrer">Открыть PDF с теорией</a>` : ""}
        </details>`);
    }

    const hints = Array.isArray(task?.hints) ? task.hints.filter(Boolean) : (task?.hint ? [task.hint] : []);
    if (hints.length) {
      parts.push(`
        <details class="student-task-help">
          <summary>Подсказка</summary>
          ${hints.map((hint, index) => `<p><b>Подсказка ${index + 1}.</b> ${formatTaskText(hint)}</p>`).join("")}
        </details>`);
    }

    if (isTeacher && task?.answer && !isSecondPartTask(task)) {
      parts.push(`
        <details class="student-task-help">
          <summary>Ответ</summary>
          <p>${formatTaskText(task.answer)}</p>
        </details>`);
    }

    const solutionFlow = Array.isArray(task?.solution_flow) ? task.solution_flow.filter(Boolean) : [];
    const solution = task?.solution_md || task?.solution;
    if (isTeacher && solutionFlow.length && !isSecondPartTask(task)) {
      parts.push(`
        <details class="student-task-help imported-task-solution">
          <summary>Решение</summary>
          <div class="imported-solution-flow">${renderPracticalFlow(solutionFlow, "Решение", false)}</div>
        </details>`);
    } else if (isTeacher && solution && !/^Ответ источника:/i.test(solution) && !isSecondPartTask(task)) {
      parts.push(`
        <details class="student-task-help">
          <summary>Решение</summary>
          <p>${formatTaskText(solution)}</p>
        </details>`);
    }

    if (!parts.length && task?.import_status === "needs_answer_key") {
      return `<div class="student-task-import-note">Ключ ответа и решение не найдены в PDF-сборнике. Задание добавлено для решения, ответ нужно внести отдельно.</div>`;
    }
    return parts.length ? `<div class="student-task-support">${parts.join("")}</div>` : "";
  }

  function selectedHomeworkTasks() {
    const course = courseBySlug(activeCourseSlug);
    if (!course) return [];
    return courseTasks(course).filter((task) => homeworkTaskSelection.has(String(task?.id)));
  }

  function renderHomeworkSelectionToolbar(visibleTasks) {
    if (!isTeacher) return "";
    const visibleIds = (visibleTasks || []).map((task) => String(task?.id)).filter(Boolean);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => homeworkTaskSelection.has(id));
    const count = selectedHomeworkTasks().length;
    return `
      <section class="homework-course-toolbar" aria-label="Назначение домашней работы">
        <div class="homework-course-toolbar-copy">
          <span>Шаг 2 из 3 · Выберите задачи</span>
          <b><strong data-homework-selected-count>${count}</strong> ${count === 1 ? "задание выбрано" : "заданий выбрано"}</b>
          ${homeworkFlashMessage ? `<small class="homework-course-flash">${escapeHtml(homeworkFlashMessage)}</small>` : ""}
        </div>
        <div class="homework-course-toolbar-actions">
          <button class="student-secondary" type="button" data-homework-select-visible="${allVisibleSelected ? "clear" : "select"}" ${visibleIds.length ? "" : "disabled"}>${allVisibleSelected ? "Снять с экрана" : "Выбрать на экране"}</button>
          <button class="student-secondary is-quiet" type="button" data-homework-clear-selection ${count ? "" : "disabled"}>Очистить</button>
          <button class="student-primary" type="button" data-open-homework-assign ${count ? "" : "disabled"}>Кому и когда →</button>
        </div>
      </section>`;
  }

  function refreshHomeworkSelectionUi() {
    const count = selectedHomeworkTasks().length;
    const inputs = $$('[data-homework-task-select]');
    inputs.forEach((input) => {
      input.checked = homeworkTaskSelection.has(String(input.dataset.homeworkTaskSelect));
      input.closest(".student-course-task-card")?.classList.toggle("is-homework-selected", input.checked);
    });
    $$('[data-homework-selected-count]').forEach((node) => { node.textContent = String(count); });
    $$('[data-open-homework-assign], [data-homework-clear-selection]').forEach((button) => { button.disabled = count === 0; });
    const allVisibleSelected = inputs.length > 0 && inputs.every((input) => input.checked);
    $$('[data-homework-select-visible]').forEach((button) => {
      button.dataset.homeworkSelectVisible = allVisibleSelected ? "clear" : "select";
      button.textContent = allVisibleSelected ? "Снять с экрана" : "Выбрать на экране";
    });
  }

  function defaultHomeworkDueDate() {
    const date = new Date();
    date.setDate(date.getDate() + 7);
    return toDateKey(date);
  }

  function homeworkRecipientLabel() {
    return students.find(item => item.id === homeworkRecipients.studentId)?.name || groups.find(item => item.id === homeworkRecipients.groupId)?.name || "";
  }

  function preselectHomeworkRecipients(wrapper) {
    wrapper.querySelectorAll('input[name="studentId"], input[name="groupId"]').forEach(input => {
      input.checked = input.value === homeworkRecipients[input.name];
    });
  }

  function renderHomeworkStartModal() {
    $("#homeworkStartModal")?.remove();
    if (!homeworkStartModalOpen || !isTeacher) return;
    const wrapper = document.createElement("div");
    wrapper.id = "homeworkStartModal";
    wrapper.className = "homework-assign-backdrop";
    wrapper.innerHTML = `
      <section class="homework-assign-modal homework-start-modal" role="dialog" aria-modal="true" aria-labelledby="homeworkStartTitle">
        <header>
          <div><span>${escapeHtml(homeworkRecipientLabel() || "Новое назначение")}</span><h2 id="homeworkStartTitle">Выдать домашнее задание</h2></div>
          <button class="homework-modal-close" type="button" data-close-homework-start aria-label="Закрыть">×</button>
        </header>
        <div class="homework-start-courses">
          <button class="is-pdf-option" type="button" data-start-homework-pdf>
            <span class="student-course-icon">PDF</span>
            <span><b>Отправить PDF-файл</b><small>Готовый лист, вариант или подборка заданий</small></span>
            <strong>Прикрепить →</strong>
          </button>
          ${programCourses().map((course) => `
            <button type="button" data-start-homework-course="${escapeHtml(course.slug)}">
              <span class="student-course-icon">${escapeHtml(course.symbol || "•")}</span>
              <span><b>${escapeHtml(normalizeCourseTitle(course))}</b><small>${formatTaskCount(courseTasks(course).length || course.tests || 0)}</small></span>
              <strong>Выбрать →</strong>
            </button>`).join("")}
        </div>
      </section>`;
    document.body.appendChild(wrapper);
    wrapper.querySelector("button")?.focus();
  }

  function openHomeworkStartModal(recipients = {}) {
    if (!isTeacher) return;
    homeworkRecipients = recipients;
    homeworkStartModalOpen = true;
    renderHomeworkStartModal();
  }

  function startHomeworkCourse(slug) {
    if (!isTeacher || !courseBySlug(slug)) return;
    homeworkStartModalOpen = false;
    homeworkTaskSelection.clear();
    homeworkFlashMessage = "Шаг 2: отметьте нужные задачи галочками «В ДЗ»";
    if (homeworkRecipientLabel()) homeworkFlashMessage = `ДЗ для ${homeworkRecipientLabel()}: выберите задания`;
    renderHomeworkStartModal();
    openCourseInCabinet(slug, { returnTab: "homework", assignmentId: "" });
  }

  function renderHomeworkPdfModal() {
    $("#homeworkPdfModal")?.remove();
    if (!homeworkPdfModalOpen || !isTeacher) return;
    const groupOptions = groups.map((group) => `
      <label class="homework-group-option">
        <input type="checkbox" name="groupId" value="${escapeHtml(group.id)}">
        <span><b>${escapeHtml(group.name)}</b><small>${(group.studentIds || []).length.toLocaleString("ru-RU")} учеников</small></span>
      </label>`).join("");
    const studentOptions = students.map((student) => `
      <label class="homework-group-option">
        <input type="checkbox" name="studentId" value="${escapeHtml(student.id)}">
        <span><b>${escapeHtml(student.name)}</b><small>${escapeHtml(student.className || "без класса")}</small></span>
      </label>`).join("");
    const wrapper = document.createElement("div");
    wrapper.id = "homeworkPdfModal";
    wrapper.className = "homework-assign-backdrop";
    wrapper.innerHTML = `
      <section class="homework-assign-modal homework-pdf-assign-modal" role="dialog" aria-modal="true" aria-labelledby="homeworkPdfTitle">
        <header>
          <div><span>PDF-домашнее задание</span><h2 id="homeworkPdfTitle">Прикрепить и назначить файл</h2></div>
          <button class="homework-modal-close" type="button" data-close-homework-pdf aria-label="Закрыть">×</button>
        </header>
        <form id="homeworkPdfForm">
          <label class="homework-pdf-picker">
            <input name="pdfFile" type="file" accept="application/pdf,.pdf" required>
            <span class="homework-pdf-picker-icon">PDF</span>
            <span><b>Выберите PDF-файл</b><small data-homework-pdf-name>До 25 МБ · файл сохранится в кабинете</small></span>
            <strong>Обзор</strong>
          </label>
          <label class="homework-pdf-picker">
            <input name="answerPdfFile" type="file" accept="application/pdf,.pdf">
            <span class="homework-pdf-picker-icon">✓</span>
            <span><b>Ответы для преподавателя</b><small data-homework-answer-name>Необязательно · ученики этот файл не увидят</small></span>
            <strong>Обзор</strong>
          </label>
          <label class="homework-form-field">
            <span>Название домашней работы</span>
            <input name="title" type="text" value="Домашняя работа по PDF" required>
          </label>
          <label class="homework-form-field"><span>Вид работы</span><select name="workType"><option value="homework">Домашнее задание</option><option value="mock">Пробник</option></select></label>
          ${window.TochkaSeasonUI?.assignmentFields([], "homework") || ""}
          ${groups.length ? `<fieldset class="homework-group-fieldset"><legend>Группы</legend><div class="homework-group-options">${groupOptions}</div></fieldset>` : ""}
          ${students.length ? `<fieldset class="homework-group-fieldset"><legend>Отдельные ученики</legend><div class="homework-group-options">${studentOptions}</div></fieldset>` : ""}
          ${!groups.length && !students.length ? `<div class="homework-pdf-warning"><b>Сначала добавьте учеников</b><span>PDF можно будет выдать после создания хотя бы одного ученика или группы.</span></div>` : ""}
          <div class="homework-form-grid">
            <label class="homework-form-field"><span>Срок сдачи</span><input name="dueDate" type="date" value="${defaultHomeworkDueDate()}"></label>
            <label class="homework-form-field"><span>Комментарий ученикам</span><textarea name="note" rows="3" placeholder="Что выполнить и как оформить решение"></textarea></label>
          </div>
          <small class="homework-form-message" aria-live="polite"></small>
          <footer>
            <button class="student-secondary" type="button" data-close-homework-pdf>Отмена</button>
            <button class="student-primary" type="submit" ${groups.length || students.length ? "" : "disabled"}>Отправить PDF</button>
          </footer>
        </form>
      </section>`;
    document.body.appendChild(wrapper);
    preselectHomeworkRecipients(wrapper);
    wrapper.querySelector("input, button")?.focus({ preventScroll: true });
  }

  function openHomeworkPdfModal() {
    if (!isTeacher) return;
    homeworkStartModalOpen = false;
    homeworkPdfModalOpen = true;
    renderHomeworkStartModal();
    renderHomeworkPdfModal();
  }

  async function savePdfHomeworkAssignment(form) {
    const message = $(".homework-form-message", form);
    const submit = $("button[type='submit']", form);
    const data = new FormData(form);
    const groupIds = data.getAll("groupId").map(String);
    const studentIds = data.getAll("studentId").map(String);
    const file = data.get("pdfFile");
    const answerFile = data.get("answerPdfFile");
    if (!groupIds.length && !studentIds.length) {
      if (message) message.textContent = "Выберите группу или хотя бы одного ученика";
      return;
    }
    if (!file?.size) {
      if (message) message.textContent = "Выберите PDF-файл";
      return;
    }
    if (!homeworkFiles?.save) {
      if (message) message.textContent = "Хранилище PDF не загрузилось. Обновите страницу.";
      return;
    }
    let pdf = null;
    let answerPdf = null;
    try {
      if (submit) {
        submit.disabled = true;
        submit.textContent = "Сохраняем…";
      }
      if (message) message.textContent = "Сохраняем PDF и выдаём ученикам…";
      pdf = await homeworkFiles.save(file);
      if (answerFile?.size) answerPdf = await homeworkFiles.save(answerFile);
      await auth.createHomeworkAssignment({
        kind: "pdf",
        workType: data.get("workType"),
        seasonMode: data.get("seasonMode"),
        title: data.get("title"),
        pdf,
        answerPdf,
        groupIds,
        studentIds,
        dueDate: data.get("dueDate"),
        note: data.get("note")
      });
      const targetNames = [
        ...groups.filter((group) => groupIds.includes(group.id)).map((group) => group.name),
        ...students.filter((student) => studentIds.includes(student.id)).map((student) => student.name)
      ].join(", ");
      homeworkFlashMessage = `PDF назначен: ${targetNames}`;
      homeworkRecipients = {};
      teacherHomeworkFilter = "all";
      window.TochkaTeacherWorkspace?.notify(homeworkFlashMessage);
      homeworkPdfModalOpen = false;
      renderHomeworkPdfModal();
      renderHomework();
      renderHomeDashboard();
      renderGreeting();
      renderTeacherPanel();
      switchTab("homework");
    } catch (error) {
      if (pdf?.id) await homeworkFiles.remove(pdf.id).catch(() => {});
      if (answerPdf?.id) await homeworkFiles.remove(answerPdf.id).catch(() => {});
      if (message) message.textContent = error?.message || "Не удалось отправить PDF";
      if (submit) {
        submit.disabled = false;
        submit.textContent = "Отправить PDF";
      }
    }
  }

  function closeHomeworkPdfPreview() {
    $("#homeworkPdfPreview")?.remove();
    if (homeworkPdfPreviewUrl) URL.revokeObjectURL(homeworkPdfPreviewUrl);
    homeworkPdfPreviewUrl = "";
  }

  async function openHomeworkPdfPreview(assignment, fileKey = "pdf") {
    if (!isPdfHomework(assignment) || (fileKey === "answerPdf" && !isTeacher)) return;
    const file = assignment?.[fileKey];
    if (!file?.id) return;
    const isAnswer = fileKey === "answerPdf";
    closeHomeworkPdfPreview();
    const wrapper = document.createElement("div");
    wrapper.id = "homeworkPdfPreview";
    wrapper.className = "homework-assign-backdrop";
    wrapper.innerHTML = `<section class="homework-pdf-preview-modal" role="dialog" aria-modal="true" aria-label="PDF домашнего задания"><header><div><span>${isAnswer ? "Ответы для преподавателя" : "PDF-домашнее задание"}</span><h2>${escapeHtml(assignment.title || "Домашняя работа")}</h2></div><button class="homework-modal-close" type="button" data-close-homework-pdf-preview aria-label="Закрыть">×</button></header><div class="homework-pdf-loading"><b>Открываем PDF…</b><span>${escapeHtml(file.name || "homework.pdf")}</span></div></section>`;
    document.body.appendChild(wrapper);
    try {
      const record = await homeworkFiles?.get?.(file.id);
      if (!record?.blob) throw new Error("Файл не найден в локальном хранилище");
      if (!document.body.contains(wrapper)) return;
      homeworkPdfPreviewUrl = URL.createObjectURL(record.blob);
      wrapper.querySelector(".homework-pdf-preview-modal").innerHTML = `
        <header><div><span>${isAnswer ? "Ответы для преподавателя" : `PDF-домашнее задание · ${escapeHtml(homeworkPdfSize(assignment))}`}</span><h2>${escapeHtml(assignment.title || "Домашняя работа")}</h2><p>${escapeHtml(file.name || "homework.pdf")}</p></div><button class="homework-modal-close" type="button" data-close-homework-pdf-preview aria-label="Закрыть">×</button></header>
        <div class="homework-pdf-viewer"><iframe src="${escapeHtml(homeworkPdfPreviewUrl)}#toolbar=1&navpanes=0" title="${escapeHtml(file.name || "PDF домашнего задания")}"></iframe></div>
        <footer><a class="student-secondary" href="${escapeHtml(homeworkPdfPreviewUrl)}" target="_blank" rel="noopener">Открыть в новой вкладке</a><a class="student-primary" href="${escapeHtml(homeworkPdfPreviewUrl)}" download="${escapeHtml(file.name || "homework.pdf")}">Скачать PDF</a></footer>`;
      wrapper.querySelector("button")?.focus({ preventScroll: true });
    } catch (error) {
      const loading = $(".homework-pdf-loading", wrapper);
      if (loading) loading.innerHTML = `<b>PDF не открылся</b><span>${escapeHtml(error?.message || "Попробуйте обновить страницу")}</span>`;
    }
  }

  function renderHomeworkAssignModal() {
    $("#homeworkAssignModal")?.remove();
    if (!homeworkAssignModalOpen) return;
    const course = courseBySlug(homeworkAssignCourseSlug || activeCourseSlug);
    const tasks = selectedHomeworkTasks();
    const initialWorkType = course.slug === "oge-past-variants" ? "mock" : "homework";
    const wrapper = document.createElement("div");
    wrapper.id = "homeworkAssignModal";
    wrapper.className = "homework-assign-backdrop";
    const groupOptions = groups.map((group) => `
      <label class="homework-group-option">
        <input type="checkbox" name="groupId" value="${escapeHtml(group.id)}">
        <span><b>${escapeHtml(group.name)}</b><small>${(group.studentIds || []).length.toLocaleString("ru-RU")} учеников</small></span>
      </label>`).join("");
    const studentOptions = students.map((student) => `
      <label class="homework-group-option">
        <input type="checkbox" name="studentId" value="${escapeHtml(student.id)}">
        <span><b>${escapeHtml(student.name)}</b><small>${escapeHtml(student.className || "без класса")}</small></span>
      </label>`).join("");
    wrapper.innerHTML = `
      <section class="homework-assign-modal" role="dialog" aria-modal="true" aria-labelledby="homeworkAssignTitle">
        <header>
          <div>
            <span>Шаг 3 из 3</span>
            <h2 id="homeworkAssignTitle">Кому и когда выдать ДЗ</h2>
          </div>
          <button class="homework-modal-close" type="button" data-close-homework-assign aria-label="Закрыть">×</button>
        </header>
        ${groups.length || students.length ? `
          <form id="homeworkAssignForm">
            <div class="homework-assignment-summary">
              <b>${escapeHtml(normalizeCourseTitle(course))}</b>
              <span>${formatTaskCount(tasks.length)} выбрано</span>
            </div>
            <label class="homework-form-field">
              <span>Название</span>
              <input name="title" type="text" value="Домашняя работа: ${escapeHtml(normalizeCourseTitle(course))}" required>
            </label>
            <label class="homework-form-field"><span>Вид работы</span><select name="workType"><option value="homework" ${initialWorkType === "homework" ? "selected" : ""}>Домашнее задание</option><option value="mock" ${initialWorkType === "mock" ? "selected" : ""}>Пробник</option></select></label>
            ${window.TochkaSeasonUI?.assignmentFields(tasks, initialWorkType) || ""}
            ${groups.length ? `<fieldset class="homework-group-fieldset">
              <legend>Группы</legend>
              <div class="homework-group-options">${groupOptions}</div>
            </fieldset>` : ""}
            ${students.length ? `<fieldset class="homework-group-fieldset">
              <legend>Отдельные ученики</legend>
              <div class="homework-group-options">${studentOptions}</div>
            </fieldset>` : ""}
            <div class="homework-form-grid">
              <label class="homework-form-field">
                <span>Срок сдачи</span>
                <input name="dueDate" type="date" value="${defaultHomeworkDueDate()}">
              </label>
              <label class="homework-form-field">
                <span>Комментарий ученикам</span>
                <textarea name="note" rows="3" placeholder="Например: сначала прочитайте условие к схеме"></textarea>
              </label>
            </div>
            <small class="homework-form-message" aria-live="polite"></small>
            <footer>
              <button class="student-secondary" type="button" data-close-homework-assign>Отмена</button>
              <button class="student-primary" type="submit">Назначить ДЗ</button>
            </footer>
          </form>` : `
          <form class="homework-no-groups" id="homeworkQuickGroupForm">
            <b>Создайте первую группу</b>
            <p>Группа сохранится в кабинете, и сразу после этого вы сможете назначить ей выбранные задания.</p>
            <label class="homework-form-field">
              <span>Название группы</span>
              <input name="groupName" type="text" placeholder="Например: 9А или ОГЭ, вторник" required>
            </label>
            ${students.length ? `
              <fieldset class="homework-group-fieldset">
                <legend>Добавить учеников</legend>
                <div class="homework-group-options">${students.map((student) => `
                  <label class="homework-group-option">
                    <input type="checkbox" name="studentId" value="${escapeHtml(student.id)}">
                    <span><b>${escapeHtml(student.name)}</b><small>${escapeHtml(student.className || "без класса")}</small></span>
                  </label>`).join("")}</div>
              </fieldset>` : `<small class="homework-empty-group-note">Учеников пока нет. Можно создать пустую группу и добавить их позже.</small>`}
            <small class="homework-form-message" aria-live="polite"></small>
            <div>
              <button class="student-secondary" type="button" data-close-homework-assign>Закрыть</button>
              <button class="student-primary" type="submit">Создать группу</button>
            </div>
          </form>`}
      </section>`;
    document.body.appendChild(wrapper);
    preselectHomeworkRecipients(wrapper);
    wrapper.querySelector("input, button, a")?.focus();
  }

  function openHomeworkAssignModal() {
    if (!isTeacher || !selectedHomeworkTasks().length) return;
    homeworkAssignCourseSlug = activeCourseSlug;
    homeworkAssignModalOpen = true;
    homeworkFlashMessage = "";
    renderHomeworkAssignModal();
  }

  async function saveHomeworkAssignment(form) {
    const message = $(".homework-form-message", form);
    const data = new FormData(form);
    const groupIds = data.getAll("groupId").map(String);
    const studentIds = data.getAll("studentId").map(String);
    if (!groupIds.length && !studentIds.length) {
      if (message) message.textContent = "Выберите группу или хотя бы одного ученика";
      return;
    }
    try {
      const assignment = await auth.createHomeworkAssignment({
        title: data.get("title"),
        courseSlug: homeworkAssignCourseSlug || activeCourseSlug,
        workType: data.get("workType"),
        groupIds,
        studentIds,
        taskIds: selectedHomeworkTasks().map((task) => task.id),
        seasonMode: data.get("seasonMode"),
        dueDate: data.get("dueDate"),
        note: data.get("note")
      });
      const targetNames = [
        ...groups.filter((group) => groupIds.includes(group.id)).map((group) => group.name),
        ...students.filter((student) => studentIds.includes(student.id)).map((student) => student.name)
      ].join(", ");
      homeworkFlashMessage = `Назначено: ${targetNames}`;
      homeworkRecipients = {};
      teacherHomeworkFilter = "all";
      window.TochkaTeacherWorkspace?.notify(homeworkFlashMessage);
      homeworkTaskSelection.clear();
      homeworkAssignModalOpen = false;
      renderHomeworkAssignModal();
      renderHomework();
      renderHomeDashboard();
      renderGreeting();
      renderTeacherPanel();
      const course = courseBySlug(assignment.courseSlug);
      if (course) renderCourseTaskView(course);
      switchTab("homework");
    } catch (error) {
      if (message) message.textContent = error?.message || "Не удалось назначить домашнюю работу";
    }
  }

  async function saveQuickHomeworkGroup(form) {
    const message = $(".homework-form-message", form);
    const data = new FormData(form);
    try {
      await auth.createGroup({
        name: data.get("groupName"),
        studentIds: data.getAll("studentId").map(String),
        courseSlugs: [homeworkAssignCourseSlug || activeCourseSlug]
      });
      groups = typeof auth?.groups === "function" ? auth.groups() : groups;
      renderHomeworkAssignModal();
    } catch (error) {
      if (message) message.textContent = error?.message || "Не удалось создать группу";
    }
  }

  function homeworkAssignmentById(id) {
    return homeworkAssignmentsForUser().find((assignment) => assignment.id === id) || null;
  }

  function assignmentTasks(assignment) {
    const taskMap = new Map(courseTasks(courseBySlug(assignment?.courseSlug)).map((task) => [String(task?.id), task]));
    return (assignment?.taskIds || []).map((id) => taskMap.get(String(id))).filter(Boolean);
  }

  function assignmentTaskTitle(assignment, task) {
    const number = taskNumber(task);
    if (assignment?.courseSlug === "oge-algebra-2026") {
      const prototype = topicPrototypeNumber(task?.topic, 1);
      return `№${number} · ${algebraTopicDisplay({ number, topic: taskTopic(task) }, Math.max(0, prototype - 1)).title}`;
    }
    return `№${number} · ${taskTopic(task)}`;
  }

  function openHomeworkReviewModal(assignmentId, studentId = "") {
    if (!isTeacher) return;
    const assignment = homeworkAssignmentById(assignmentId);
    if (!assignment) return;
    const submissions = assignmentStudentSubmissions(assignment);
    const preferred = submissions.find((item) => item.studentId === studentId)
      || submissions.find((item) => item.ready && !item.review)
      || submissions[0];
    homeworkReviewAssignmentId = assignment.id;
    homeworkReviewStudentId = preferred?.studentId || "";
    homeworkReviewFlashMessage = "";
    renderHomeworkReviewModal();
  }

  function renderHomeworkReviewModal() {
    $("#homeworkReviewModal")?.remove();
    if (!isTeacher || !homeworkReviewAssignmentId) return;
    const assignment = homeworkAssignmentById(homeworkReviewAssignmentId);
    if (!assignment) {
      homeworkReviewAssignmentId = "";
      return;
    }
    const submissions = assignmentStudentSubmissions(assignment);
    const selected = submissions.find((item) => item.studentId === homeworkReviewStudentId) || submissions[0];
    if (selected) homeworkReviewStudentId = selected.studentId;
    const pdfHomework = isPdfHomework(assignment);
    const tasks = assignmentTasks(assignment);
    const latestByTask = new Map((selected?.latestAttempts || []).map((attempt) => [String(attempt.taskId), attempt]));
    const review = selected?.review || null;
    const defaultPoints = review?.points ?? selected?.progress.correct ?? 0;
    const defaultMaximum = review?.maxPoints || Math.max(1, tasks.length || assignment.taskIds?.length || 1);
    const wrapper = document.createElement("div");
    wrapper.id = "homeworkReviewModal";
    wrapper.className = "homework-assign-backdrop";
    wrapper.innerHTML = `
      <section class="homework-review-modal" role="dialog" aria-modal="true" aria-labelledby="homeworkReviewTitle">
        <header>
          <div><span>Проверка домашней работы</span><h2 id="homeworkReviewTitle">${escapeHtml(assignment.title || "Домашняя работа")}</h2><p>${escapeHtml(homeworkSourceLabel(assignment))} · ${pdfHomework ? `${escapeHtml(assignment.pdf?.name || "homework.pdf")} · ${escapeHtml(homeworkPdfSize(assignment))}` : formatTaskCount(tasks.length)}</p></div>
          <button class="homework-modal-close" type="button" data-close-homework-review aria-label="Закрыть">×</button>
        </header>
        ${submissions.length ? `<div class="homework-review-layout">
          <aside class="homework-review-students" aria-label="Ученики">
            <div><b>Ученики: ${submissions.length}</b><span>Проверено: ${submissions.filter((item) => item.review).length}</span></div>
            ${submissions.map((item) => `
              <button class="${item.studentId === selected?.studentId ? "is-active" : ""}" type="button" data-review-homework-student="${escapeHtml(item.studentId)}">
                <span><b>${escapeHtml(item.student?.name || "Ученик")}</b><small>${pdfHomework ? (item.submittedAt ? "PDF сдан" : "PDF не сдан") : `${item.progress.completed}/${item.progress.total} выполнено`}</small></span>
                <em class="is-${item.state.key}">${escapeHtml(item.state.label)}</em>
              </button>`).join("")}
          </aside>
          <div class="homework-review-workspace">
            <div class="homework-review-summary">
              ${pdfHomework ? `
                <div><span>Статус</span><b>${escapeHtml(selected.state.label)}</b></div>
                <div><span>Сдано</span><b>${selected.submittedAt ? new Date(selected.submittedAt).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : "—"}</b></div>
                <div><span>Формат</span><b>PDF</b></div>
                <div><span>Оценка</span><b>${review ? `${review.points}/${review.maxPoints}` : "—"}</b></div>` : `
                <div><span>Выполнено</span><b>${selected.progress.completed}/${selected.progress.total}</b></div>
                <div><span>Верно автоматически</span><b>${selected.progress.correct}</b></div>
                <div><span>Попыток</span><b>${selected.attempts.length}</b></div>
                <div><span>Ручная проверка</span><b>${selected.pendingManual}</b></div>`}
            </div>
            <div class="homework-review-task-list">
              ${pdfHomework ? `<article class="homework-review-task homework-review-pdf">
                <div><span>PDF</span><b>${escapeHtml(assignment.pdf?.name || "homework.pdf")}</b><em class="is-${selected.state.key}">${escapeHtml(selected.state.label)}</em></div>
                <p>${selected.submittedAt ? `Ученик отметил работу выполненной ${new Date(selected.submittedAt).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.` : "Ученик ещё не отправил работу на проверку."}</p>
                <button class="student-secondary homework-review-pdf-open" type="button" data-open-homework-pdf="${escapeHtml(assignment.id)}">Открыть выданный PDF</button>
                ${assignment.answerPdf?.id ? `<button class="student-secondary homework-review-pdf-open" type="button" data-open-homework-answer="${escapeHtml(assignment.id)}">Открыть ответы</button>` : ""}
                ${window.TochkaHomeworkSubmission?.renderFiles(assignment, selected.studentId) || ""}
              </article>` : tasks.map((task, index) => {
                const attempt = latestByTask.get(String(task.id));
                const state = auth.attemptOutcome(selected.attempts, task.id, assignment.courseSlug, assignment.id);
                const taskAttempts = window.TochkaAttemptHistory?.forTask(selected.attempts, task.id, assignment.courseSlug, assignment.id) || [];
                return `<article class="homework-review-task is-${state.key}">
                  <div><span>${index + 1}</span><b>${escapeHtml(assignmentTaskTitle(assignment, task))}</b><em class="is-${state.key}">${escapeHtml(state.label)}</em></div>
                  <p><strong>Ответ ученика:</strong> ${escapeHtml(attempt?.value || "—")}${task.answer ? `<small>Ключ: ${escapeHtml(task.answer)}</small>` : task.answer_source_only ? `<small>${sourceAnswerLink(task)}</small>` : ""}</p>
                  ${window.TochkaAttemptHistory?.render(taskAttempts, { correctAnswer: task.answer }) || ""}
                  <details class="teacher-review-statement"><summary>Условие задания</summary>${renderHomeworkTaskStatement(task, index, assignment.courseSlug)}</details>
                </article>`;
              }).join("")}
            </div>
            <form class="homework-review-form" id="homeworkReviewForm">
              <input type="hidden" name="assignmentId" value="${escapeHtml(assignment.id)}">
              <input type="hidden" name="studentId" value="${escapeHtml(selected.studentId)}">
              <div class="homework-review-score">
                <label><span>Баллы</span><input name="points" type="number" min="0" value="${defaultPoints}" required></label>
                <label><span>Из скольких</span><input name="maxPoints" type="number" min="1" value="${defaultMaximum}" required></label>
              </div>
              <label class="homework-form-field"><span>Комментарий ученику</span><textarea name="comment" rows="3" placeholder="Что получилось и что повторить">${escapeHtml(review?.comment || "")}</textarea></label>
              <div class="homework-review-form-actions">
                <small class="homework-form-message">${escapeHtml(homeworkReviewFlashMessage)}</small>
                <button class="student-primary" type="submit">${review ? "Обновить оценку" : "Сохранить проверку"}</button>
              </div>
            </form>
          </div>
        </div>` : `<div class="homework-dashboard-empty"><b>Некому проверять</b><span>В назначении нет учеников. Измените группу или создайте новое ДЗ.</span></div>`}
      </section>`;
    document.body.appendChild(wrapper);
    wrapper.querySelector("input[name='points'], button")?.focus();
  }

  async function saveHomeworkReview(form) {
    const message = $(".homework-form-message", form);
    const data = new FormData(form);
    try {
      const result = await auth.reviewHomeworkAssignment(data.get("assignmentId"), data.get("studentId"), {
        points: data.get("points"),
        maxPoints: data.get("maxPoints"),
        comment: data.get("comment")
      });
      homeworkReviewAssignmentId = result.assignment.id;
      homeworkReviewStudentId = result.review.studentId;
      homeworkReviewFlashMessage = `Оценка сохранена: ${homeworkScoreText(result.review)}`;
      renderHomeworkReviewModal();
      renderHomework();
      renderHomeDashboard();
      renderGreeting();
      renderTeacherPanel();
    } catch (error) {
      if (message) message.textContent = error?.message || "Не удалось сохранить проверку";
    }
  }

  function renderHomeworkTaskStatement(task, index, courseSlug) {
    if (courseSlug === "oge-1-5-2026") return renderPracticalContext(task) + renderPracticalTaskContent(task);
    const trusted = trustedAlgebraTaskText(task, courseSlug);
    if (!trusted && task.task_flow?.length) return renderPracticalFlow(task.task_flow, "Условие задания", false);
    const images = trusted ? "" : renderTaskImages(task, index, courseSlug);
    const copy = trusted || task.statement_md || task.text || "";
    return `${images ? `<div class="student-course-task-images">${images}</div>` : ""}${trusted || task.display_mode !== "image_only" || !images ? `<div class="student-course-task-text"><p>${formatTaskText(copy)}</p></div>` : ""}`;
  }

  function trustedAlgebraTaskText(task, courseSlug = activeCourseSlug) {
    if (task?.verified_text) return task.verified_text;
    if (courseSlug !== "oge-algebra-2026" || Number(taskNumber(task)) !== 6) return "";
    const prototype = topicPrototypeNumber(task?.topic);
    const raw = String(task?.statement_md || task?.text || "").replace(/\s+/g, " ").trim();
    const operands = raw.match(/-?\d+[,.]\d+/g) || [];
    if (prototype === 1 && operands.length >= 2 && raw.includes("+")) {
      return `Найдите значение выражения ${operands[0]} + ${operands[1]}.`;
    }
    if (prototype === 3 && operands.length >= 2) {
      return `Найдите значение выражения ${operands[0]} · ${operands[1]}.`;
    }
    return "";
  }

  function readableCourseTaskTopic(task) {
    if (task?.verified_topic) return task.verified_topic;
    if (activeCourseSlug !== "oge-algebra-2026") return taskTopic(task);
    const prototype = topicPrototypeNumber(task?.topic, 1);
    return algebraTopicDisplay({ number: taskNumber(task), topic: taskTopic(task) }, Math.max(0, prototype - 1)).title;
  }

  function renderCourseTaskCard(task, index) {
    const assignment = activeHomeworkAssignment();
    const attemptState = courseTaskAttemptState(task, assignment?.id || "");
    const savedAttempt = attemptState.latest;
    const submitted = Boolean(assignment && assignmentSubmissionForStudent(assignment, user?.id).ready);
    const locked = !isTeacher && (submitted || attemptState.locked);
    const savedValue = readTaskDraft(task.id) ?? savedAttempt?.value ?? "";
    const attemptOutcome = auth.attemptOutcome(attemptState.rows, task.id, activeCourseSlug, assignment?.id || "");
    const stateClass = attemptOutcome.key === "new" ? "" : `is-${attemptOutcome.key}`;
    const checkLabel = attemptState.correct ? "Ответ засчитан" : attemptState.manual ? "Отправлено" : attemptState.used >= 3 ? "Проверки закончились" : isSecondPartTask(task) || !String(task.answer ?? "").trim() ? "Сохранить решение" : "Проверить";
    const number = taskNumber(task);
    const isPracticalCard = activeCourseSlug === "oge-1-5-2026";
    const trustedText = trustedAlgebraTaskText(task);
    const images = isPracticalCard || trustedText ? "" : renderTaskImages(task, index);
    const source = task?.source_provider || task?.source_name || task?.source_page_title || "Банк заданий";
    const support = renderTaskSupport(task);
    const rawText = trustedText || task?.statement_md || task?.text || task?.fipi_html || "";
    const text = isPracticalCard ? cleanPracticalTaskText(rawText) : rawText;
    const contextText = isPracticalCard ? cleanPracticalTaskText(task?.context_text || "") : "";
    const shouldShowContext = Boolean(contextText) && (activePracticalNumber !== "set" || index === 0);
    const shouldShowFlowContext = activePracticalNumber !== "set" || index === 0;
    const hasTaskFlow = !trustedText && Array.isArray(task?.task_flow) && task.task_flow.length;
    const flowHtml = isPracticalCard
      ? [
          shouldShowFlowContext ? renderPracticalContext(task) : "",
          renderPracticalTaskContent(task)
        ].join("")
      : (hasTaskFlow ? renderPracticalFlow(task?.task_flow, "Текст задачи", false) : "");
    const hasFlow = Boolean(flowHtml.trim());
    const shouldShowText = !hasFlow && (Boolean(trustedText) || task?.display_mode !== "image_only") && (Boolean(text) || !images);
    const isSourceImageTask = !isPracticalCard && Boolean(images) && task?.display_mode === "image_only";
    return `
      <article data-course-task-id="${escapeHtml(task.id)}" class="student-course-task-card ${isPracticalCard ? "is-practical-card" : ""} ${isSourceImageTask ? "is-source-image-task" : ""} ${trustedText ? "is-transcribed-task" : ""} ${homeworkTaskSelection.has(String(task?.id)) ? "is-homework-selected" : ""}">
        <header>
          <span>Задание №${escapeHtml(number)}</span>
          <b>${escapeHtml(readableCourseTaskTopic(task))}</b>
          ${isTeacher ? `<label class="homework-task-picker"><input type="checkbox" data-homework-task-select="${escapeHtml(task.id)}" ${homeworkTaskSelection.has(String(task?.id)) ? "checked" : ""}><span>В ДЗ</span></label>` : ""}
          <em>${index + 1}</em>
        </header>
        ${hasFlow ? flowHtml : `
        ${shouldShowContext ? `<div class="student-course-task-text is-practical-copy is-context-copy">
          <b>Текст условия</b>
          <p>${formatTaskText(contextText)}</p>
        </div>` : ""}
        ${images ? `<div class="student-course-task-images">${images}</div>` : ""}
        ${shouldShowText ? `<div class="student-course-task-text ${isPracticalCard ? "is-practical-copy" : ""} ${trustedText ? "is-algebra-transcription" : ""}">
          ${isPracticalCard && images ? "<b>Текст задачи</b>" : ""}
          <p>${formatTaskText(text)}</p>
        </div>` : ""}`}
        ${task.verified_figure ? `<figure class="verified-circle-diagram"><img src="${escapeHtml(task.verified_figure)}" alt="Окружность с диаметрами AC и BD"></figure>` : ""}
        <div class="student-course-answer-row answer-row ${stateClass}" data-course-answer-row="${escapeHtml(task.id)}">
          <label>
            <span>Ответ</span>
            <input data-course-task-answer="${escapeHtml(task.id)}" type="text" autocomplete="off" aria-label="Ответ к заданию ${index + 1}" value="${escapeHtml(savedValue)}" ${locked ? "disabled" : ""} placeholder="${isSecondPartTask(task) ? "Краткий ответ, если он есть" : "Введи ответ"}">
          </label>
          <button class="student-primary" type="button" data-course-check-task="${escapeHtml(task.id)}" ${locked ? "disabled" : ""}>${checkLabel}</button>
          ${mathHelperHtml(task)}
          ${solutionUploadHtml(task)}
          <small class="answer-status" aria-live="polite">${submitted && !savedAttempt ? "Работа уже отправлена" : courseAttemptStatusText(attemptState)}</small>
        </div>
        ${support}
        ${isTeacher ? `<small>Источник: ${escapeHtml(source)}</small>` : ""}
      </article>`;
  }

  function practicalCompleteSets(group) {
    const numbers = ["1", "2", "3", "4", "5"];
    const buckets = numbers.map((number) => group.numbers.get(number) || []);
    const count = Math.min(...buckets.map((bucket) => bucket.length));
    if (!Number.isFinite(count) || count < 1) return [];
    return Array.from({ length: count }, (_, setIndex) => numbers.map((number, numberIndex) => ({
      ...buckets[numberIndex][setIndex],
      _practicalSetIndex: setIndex + 1,
      _practicalSetNumber: number
    })));
  }

  function renderPracticalSetCards(sets) {
    return sets.map((setTasks, setIndex) => `
      <section class="student-practical-set">
        <div class="student-practical-set-head">
          <b>Комплект ${setIndex + 1}</b>
          <span>№1, №2, №3, №4, №5 — все сразу</span>
        </div>
        ${setTasks.map((task, taskIndex) => renderCourseTaskCard(task, taskIndex)).join("")}
      </section>`).join("");
  }

  function renderPracticalCourseTaskView(course) {
    const node = $("#studentCourseTasks");
    if (!node) return;
    const existingGroupsNode = $(".student-course-groups", node);
    const previousScroll = existingGroupsNode
      ? existingGroupsNode.scrollTop
      : Number(localStorage.getItem(practicalScrollKey(course)) || 0);
    const groups = practicalTopicGroups(course);
    if (!groups.length) {
      node.innerHTML = `<div class="student-empty-state"><b>Задания пока не найдены</b><span>Для этого курса в данных нет задач №1–5.</span></div>`;
      return;
    }
    restorePracticalState(course, groups);
    const selectedTopic = groups.find((group) => group.key === activePracticalTopic) || groups[0];
    const selectedSets = practicalCompleteSets(selectedTopic);
    if (activePracticalNumber === "set" && !selectedSets.length) {
      activePracticalNumber = ["1", "2", "3", "4", "5"].find((number) => selectedTopic.numbers.has(number)) || "1";
    }
    if (activePracticalNumber !== "set" && !selectedTopic.numbers.has(activePracticalNumber)) {
      activePracticalNumber = ["1", "2", "3", "4", "5"].find((number) => selectedTopic.numbers.has(number)) || "1";
    }
    const selectedTasks = selectedTopic.numbers.get(activePracticalNumber) || [];
    const topicButtons = groups.map((group) => {
      const isOpen = group.key === expandedPracticalTopic;
      const isSelected = group.key === activePracticalTopic;
      const setCount = practicalCompleteSets(group).length;
      const setButton = setCount ? `
          <button class="student-course-number-button is-set ${isSelected && activePracticalNumber === "set" ? "is-active" : ""}" type="button" data-practical-topic="${escapeHtml(group.key)}" data-practical-number="set">
            <b>№1–5</b>
            <span>${setCount.toLocaleString("ru-RU")} компл.</span>
          </button>` : "";
      const numberButtons = ["1", "2", "3", "4", "5"].map((number) => {
        const count = group.numbers.get(number)?.length || 0;
        if (!count) return "";
        const isActive = isSelected && activePracticalNumber === number;
        return `
          <button class="student-course-number-button ${isActive ? "is-active" : ""}" type="button" data-practical-topic="${escapeHtml(group.key)}" data-practical-number="${number}">
            <b>№${number}</b>
            <span>${count.toLocaleString("ru-RU")}</span>
          </button>`;
      }).join("");
      return `
        <article class="student-practical-topic ${isOpen ? "is-open" : ""} ${isSelected ? "is-selected" : ""}">
          <button class="student-practical-topic-head" type="button" data-practical-topic-toggle="${escapeHtml(group.key)}" aria-expanded="${isOpen ? "true" : "false"}">
            <b>${escapeHtml(group.topic)}</b>
            <span>${group.total.toLocaleString("ru-RU")} заданий</span>
            <em aria-hidden="true">⌄</em>
          </button>
          <div class="student-course-number-grid ${isOpen ? "is-open" : ""}">
            ${setButton}
            ${numberButtons}
          </div>
        </article>`;
    }).join("");
    const activeSets = activePracticalNumber === "set" ? practicalCompleteSets(selectedTopic) : [];
    const visibleTasks = activePracticalNumber === "set" ? activeSets.flat() : selectedTasks;
    const taskCards = activePracticalNumber === "set"
      ? renderPracticalSetCards(activeSets)
      : selectedTasks.map(renderCourseTaskCard).join("");
    node.innerHTML = `
      <aside class="student-course-groups is-practical">
        <div>
          <b>Типы заданий</b>
          <span>${groups.length.toLocaleString("ru-RU")} типов</span>
        </div>
        ${topicButtons}
      </aside>
      <section class="student-course-task-feed">
        <div class="student-course-task-feed-head">
          <span>${activePracticalNumber === "set" ? "№1–5" : `№${escapeHtml(activePracticalNumber)}`}</span>
          <h3>${escapeHtml(selectedTopic.topic)}</h3>
          <b>${activePracticalNumber === "set" ? `${activeSets.length.toLocaleString("ru-RU")} комплектов` : `${selectedTasks.length.toLocaleString("ru-RU")} заданий`}</b>
        </div>
        ${renderHomeworkSelectionToolbar(visibleTasks)}
        ${taskCards}
      </section>`;
    const groupsNode = $(".student-course-groups", node);
    if (groupsNode) groupsNode.scrollTop = previousScroll;
    savePracticalState(course);
  }

  function renderAlgebraCourseTaskView(course, groupKey = activeCourseGroup) {
    const numberTitles = course.exam?.startsWith("ege-") ? Object.fromEntries(course.program.map((title, index) => [index + 1, title.replace(/^№\d+\.\s*/, "")])) : courseNumberTitles;
    const node = $("#studentCourseTasks");
    if (!node) return;
    const sections = courseNumberSections(course);
    if (!sections.length) {
      node.innerHTML = `<div class="student-empty-state"><b>Задания пока не найдены</b><span>Для курса алгебры в данных нет задач.</span></div>`;
      return;
    }

    const requestedGroup = sections.flatMap((section) => section.groups).find((group) => group.key === groupKey);
    if (requestedGroup) activeCourseNumber = String(requestedGroup.number);
    let section = sections.find((item) => String(item.number) === String(activeCourseNumber));
    if (!section) {
      section = sections[0];
      activeCourseNumber = String(section.number);
    }
    const selected = section.groups.find((group) => group.key === groupKey) || section.groups[0] || null;
    activeCourseGroup = selected?.key || "";

    const numberButtons = sections.map((item) => `
      <button class="student-algebra-number${String(item.number) === String(section.number) ? " is-active" : ""}" type="button" data-course-number="${escapeHtml(item.number)}" aria-pressed="${String(item.number) === String(section.number)}">
        <b>№${escapeHtml(item.number)}</b>
        <span>${item.tasks.length.toLocaleString("ru-RU")}</span>
      </button>`).join("");
    const topicButtons = section.groups.map((group, index) => {
      const display = algebraTopicDisplay(group, index);
      const isActive = selected?.key === group.key;
      return `
        <button class="student-algebra-topic${isActive ? " is-active" : ""}" type="button" data-course-group="${escapeHtml(group.key)}" aria-pressed="${isActive}">
          <span>${escapeHtml(section.number)}.${display.prototype}</span>
          <span><b>${escapeHtml(display.title)}</b><small>${escapeHtml(display.detail)}</small></span>
          <em>${group.tasks.length.toLocaleString("ru-RU")}</em>
        </button>`;
    }).join("");
    const selectedIndex = selected ? section.groups.findIndex((group) => group.key === selected.key) : -1;
    const selectedDisplay = selected ? algebraTopicDisplay(selected, selectedIndex) : null;
    const taskCards = selected ? selected.tasks.map(renderCourseTaskCard).join("") : "";

    node.innerHTML = `
      <aside class="student-course-groups is-algebra">
        <div>
          <b>Номера и темы</b>
          <span>${sections.length.toLocaleString("ru-RU")} номеров</span>
        </div>
        <nav class="student-algebra-numbers" aria-label="Номера заданий алгебры">
          ${numberButtons}
        </nav>
        <section class="student-algebra-topic-panel">
          <header>
            <span>№${escapeHtml(section.number)}</span>
            <div><b>${escapeHtml(numberTitles[Number(section.number)] || "Задание")}</b><small>${section.groups.length.toLocaleString("ru-RU")} подразделов</small></div>
          </header>
          <div class="student-algebra-topics">${topicButtons}</div>
        </section>
      </aside>
      <section class="student-course-task-feed">
        ${selected ? `
          <div class="student-course-task-feed-head is-algebra">
            <span>№${escapeHtml(selected.number)}</span>
            <div><h3>${escapeHtml(selectedDisplay.title)}</h3><small>${escapeHtml(selectedDisplay.detail)}</small></div>
            <b>${selected.tasks.length.toLocaleString("ru-RU")} заданий</b>
          </div>
          ${renderHomeworkSelectionToolbar(selected.tasks)}
          ${taskCards}` : `
          <div class="student-algebra-empty">
            <span>№${escapeHtml(section.number)}</span>
            <h3>Выберите подраздел</h3>
            <b>${escapeHtml(courseNumberTitles[Number(section.number)] || "Алгебра")}</b>
          </div>`}
      </section>`;
    window.TochkaBankImages?.trim(node);
  }

  function isBaseTrialCourse(course) {
    return course?.slug === "ege-base-trials-2027";
  }

  function renderBaseTrialCourseTaskView(course) {
    const node = $("#studentCourseTasks");
    if (!node) return;
    const variants = new Map();
    visibleCourseTasks(course).forEach((task) => {
      const key = task.variant_id || `variant_${task.variant_number || task.example || 1}`;
      if (!variants.has(key)) variants.set(key, []);
      variants.get(key).push(task);
    });
    const rows = [...variants.entries()].sort(([left], [right]) => left.localeCompare(right, "ru", { numeric: true }));
    if (!rows.length) {
      node.innerHTML = '<div class="student-empty-state"><b>Пробники пока не найдены</b><span>Обновите страницу или сообщите преподавателю.</span></div>';
      return;
    }
    if (!variants.has(activeTrialVariant)) activeTrialVariant = rows[0][0];
    const tasks = [...variants.get(activeTrialVariant)].sort((left, right) => Number(taskNumber(left)) - Number(taskNumber(right)));
    const activeNumber = Number(activeTrialVariant.replace(/\D/g, "")) || 1;
    const buttons = rows.map(([key, items], index) => `
      <button class="student-algebra-topic${key === activeTrialVariant ? " is-active" : ""}" type="button" data-trial-variant="${escapeHtml(key)}" aria-pressed="${key === activeTrialVariant}">
        <span>${index + 1}</span>
        <span><b>Вариант ${index + 1}</b><small>${items.length.toLocaleString("ru-RU")} заданий</small></span>
        <em>→</em>
      </button>`).join("");
    node.innerHTML = `
      <aside class="student-course-groups is-algebra">
        <div><b>Пробные варианты</b><span>${rows.length.toLocaleString("ru-RU")} варианта</span></div>
        <section class="student-algebra-topic-panel">
          <header><span>2027</span><div><b>Базовый уровень</b><small>Автоматическая проверка</small></div></header>
          <div class="student-algebra-topics">${buttons}</div>
        </section>
      </aside>
      <section class="student-course-task-feed">
        <div class="student-course-task-feed-head is-algebra">
          <span>№1–21</span>
          <div><h3>Вариант ${activeNumber}</h3><small>Каждое задание проверяется отдельно</small></div>
          <b>${tasks.length.toLocaleString("ru-RU")} заданий</b>
        </div>
        ${renderHomeworkSelectionToolbar(tasks)}
        ${tasks.map(renderCourseTaskCard).join("")}
      </section>`;
    window.TochkaBankImages?.trim(node);
  }

  function taskDraftKey(taskId) {
    return `tochka-draft-${user?.id || "guest"}-${activeHomeworkAssignmentId || activeCourseSlug}-${taskId}`;
  }

  function readTaskDraft(taskId) {
    try { return localStorage.getItem(taskDraftKey(taskId)); } catch (_) { return null; }
  }

  function refreshHomeworkRunner() {
    const assignment = activeHomeworkAssignment();
    const footer = $("#homeworkRunnerStatus");
    if (!assignment || !footer) return;
    const state = assignmentSubmissionForStudent(assignment, user?.id);
    $$("[data-homework-index]").forEach(button => {
      const task = assignmentTasks(assignment)[Number(button.dataset.homeworkIndex)];
      const outcome = auth.attemptOutcome(state.attempts, task?.id, assignment.courseSlug, assignment.id);
      button.classList.remove("is-answered", "is-correct", "is-retry", "is-wrong", "is-manual");
      if (outcome.key !== "new") button.classList.add(`is-${outcome.key}`);
      button.setAttribute("aria-label", `Задание ${Number(button.dataset.homeworkIndex) + 1}${outcome.key === "new" ? "" : `, ${outcome.label.toLocaleLowerCase("ru")}`}`);
    });
    const isMock = assignment.workType === "mock";
    const resultText = `Верно: ${state.progress.correct} · Ошибок: ${Math.max(0, state.progress.completed - state.progress.correct)}`;
    footer.innerHTML = isTeacher
      ? '<span>Просмотр заданий</span>'
      : state.ready
        ? `<b>${state.review ? homeworkScoreText(state.review) : isMock ? resultText : "Работа отправлена на проверку"}</b>${isMock ? `<p>Итог пробника сохранён в статистике.</p>` : ""}${state.review?.comment ? `<p>${escapeHtml(state.review.comment)}</p>` : ""}${window.TochkaSeasonUI?.submissionReward(assignment) || ""}<button class="student-secondary" data-student-tab="homework">К домашним заданиям</button>`
        : `<span>${isMock && state.progress.completed === state.progress.total ? `<b>${resultText}</b>` : `Ответов сохранено: <b>${state.progress.completed} из ${state.progress.total}</b>`}</span><button class="student-primary" data-submit-course-homework ${state.progress.completed < state.progress.total ? "disabled" : ""}>${isMock ? "Завершить пробник" : "Сдать домашку"}</button>`;
  }

  function activateHomeworkTaskIndex(index, { scroll = false, persist = false, immediate = false } = {}) {
    const items = $$('[data-homework-task-index]');
    if (!items.length) return;
    const nextIndex = Math.max(0, Math.min(Number(index) || 0, items.length - 1));
    const previousIndex = homeworkTaskIndex;
    homeworkTaskIndex = nextIndex;
    $$('[data-homework-index]').forEach((button) => {
      const active = Number(button.dataset.homeworkIndex) === nextIndex;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "step" : "false");
    });
    const activeButton = $(`[data-homework-index="${nextIndex}"]`);
    const nav = activeButton?.closest(".homework-runner-nav");
    if (activeButton && nav) {
      nav.scrollTo({ left: Math.max(0, activeButton.offsetLeft - nav.clientWidth / 2 + activeButton.offsetWidth / 2), behavior: scroll ? "smooth" : "auto" });
    }
    if (scroll) {
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const longJump = Math.abs(nextIndex - previousIndex) > 3;
      items[nextIndex].scrollIntoView({ block: "start", behavior: reducedMotion || immediate || longJump ? "auto" : "smooth" });
    }
    if (persist) {
      saveAppState();
      updateRoute("course");
    }
  }

  function observeHomeworkRunner() {
    homeworkRunnerObserver?.disconnect();
    homeworkRunnerObserver = null;
    if (!("IntersectionObserver" in window)) return;
    const items = $$('[data-homework-task-index]');
    if (!items.length) return;
    homeworkRunnerObserver = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting);
      if (!visible.length) return;
      visible.sort((a, b) => Math.abs(a.boundingClientRect.top - innerHeight * 0.22) - Math.abs(b.boundingClientRect.top - innerHeight * 0.22));
      activateHomeworkTaskIndex(Number(visible[0].target.dataset.homeworkTaskIndex), { persist: true });
    }, { rootMargin: "-18% 0px -70% 0px", threshold: 0 });
    items.forEach((item) => homeworkRunnerObserver.observe(item));
  }

  function renderHomeworkRunner() {
    const assignment = activeHomeworkAssignment();
    const tasks = assignmentTasks(assignment);
    const node = $("#studentCourseTasks");
    if (!tasks.length) {
      node.innerHTML = '<div class="student-empty-state"><b>Задания недоступны</b><span>Сообщите преподавателю: задания этой работы не найдены в банке.</span></div>';
      return;
    }
    homeworkTaskIndex = Math.min(Math.max(0, homeworkTaskIndex), tasks.length - 1);
    $("#studentCourseViewTitle").textContent = assignment.title || "Домашняя работа";
    $("#courseViewKind").textContent = "Домашка";
    node.innerHTML = `
      <nav class="homework-runner-nav" aria-label="Задания домашней работы">${tasks.map((task, index) => `<button type="button" data-homework-index="${index}" class="${index === homeworkTaskIndex ? "is-active" : ""}" aria-current="${index === homeworkTaskIndex ? "step" : "false"}">${index + 1}</button>`).join("")}</nav>
      <section class="student-course-task-feed homework-runner-feed">
        <div class="homework-runner-heading"><h3>Задания</h3><span>${tasks.length.toLocaleString("ru-RU")} в работе · ${assignment.courseSlug.startsWith("ege-") ? "ЕГЭ" : "ОГЭ"}</span></div>
        ${assignment.note ? `<p class="homework-runner-note">${escapeHtml(assignment.note)}</p>` : ""}
        <div class="homework-runner-list">${tasks.map((task, index) => `
          <section class="homework-runner-item" data-homework-task-index="${index}" aria-labelledby="homeworkTaskTitle${index}">
            <div class="homework-runner-item-heading"><h3 id="homeworkTaskTitle${index}">Задание ${index + 1}</h3><span>из ${tasks.length}</span></div>
            ${renderCourseTaskCard(task, index)}
          </section>`).join("")}</div>
        <div id="homeworkRunnerStatus" class="homework-runner-status" aria-live="polite"></div>
      </section>`;
    refreshHomeworkRunner();
    window.TochkaBankImages?.trim(node);
    requestAnimationFrame(() => {
      observeHomeworkRunner();
      activateHomeworkTaskIndex(homeworkTaskIndex, { scroll: homeworkTaskIndex > 0, immediate: true });
    });
  }

  function renderCourseTaskView(course, groupKey = activeCourseGroup) {
    const node = $("#studentCourseTasks");
    if (!node) return;
    node.classList.toggle("is-homework-runner", Boolean(activeHomeworkAssignment()));
    if (activeHomeworkAssignment()) {
      renderHomeworkRunner();
      return;
    }
    homeworkRunnerObserver?.disconnect();
    homeworkRunnerObserver = null;
    if (isPracticalCourse(course)) {
      renderPracticalCourseTaskView(course);
      return;
    }
    if (isBaseTrialCourse(course)) {
      renderBaseTrialCourseTaskView(course);
      return;
    }
    if (course?.slug === "oge-algebra-2026" || course?.exam?.startsWith("ege-")) {
      renderAlgebraCourseTaskView(course, groupKey);
      return;
    }
    const groups = courseTaskGroups(course);
    if (!groups.length) {
      node.innerHTML = `<div class="student-empty-state"><b>Задания пока не найдены</b><span>Для этого курса в данных нет задач.</span></div>`;
      return;
    }
    const selected = groups.find((group) => group.key === groupKey) || groups[0];
    activeCourseGroup = selected.key;
    const groupButtons = groups.map((group) => `
      <button class="student-course-group ${group.key === selected.key ? "is-active" : ""}" type="button" data-course-group="${escapeHtml(group.key)}">
        <span>№${escapeHtml(group.number)}</span>
        <b>${escapeHtml(group.topic)}</b>
        <em>${group.tasks.length.toLocaleString("ru-RU")}</em>
      </button>`).join("");
    const taskCards = selected.tasks.map(renderCourseTaskCard).join("");
    node.innerHTML = `
      <aside class="student-course-groups">
        <div>
          <b>Темы курса</b>
          <span>${groups.length.toLocaleString("ru-RU")} разделов</span>
        </div>
        ${groupButtons}
      </aside>
      <section class="student-course-task-feed">
        <div class="student-course-task-feed-head">
          <span>№${escapeHtml(selected.number)}</span>
          <h3>${escapeHtml(selected.topic)}</h3>
          <b>${selected.tasks.length.toLocaleString("ru-RU")} заданий</b>
        </div>
        ${renderHomeworkSelectionToolbar(selected.tasks)}
        ${taskCards}
      </section>`;
  }

  function sortedHomeworkAssignments() {
    return homeworkAssignmentsForUser()
      .filter((assignment) => assignment.status !== "archived")
      .sort((a, b) => String(a.dueDate || "9999-12-31").localeCompare(String(b.dueDate || "9999-12-31")) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  function teacherHomeworkSubmissions(assignments = homeworkAssignmentsForUser(), waitingOnly = false) {
    return assignments.flatMap((assignment) => assignmentStudentSubmissions(assignment)
      .filter((submission) => submission.ready && (!waitingOnly || !submission.review))
      .map((submission) => ({ assignment, ...submission })))
      .sort((a, b) => new Date(b.submittedAt || b.attempts[0]?.timestamp || 0) - new Date(a.submittedAt || a.attempts[0]?.timestamp || 0));
  }

  function teacherHomeworkQueue(assignments = homeworkAssignmentsForUser()) {
    return teacherHomeworkSubmissions(assignments, true);
  }

  function homeworkSubmittedLabel(value) {
    const parsed = new Date(value || 0);
    if (!Number.isFinite(parsed.getTime()) || !value) return "Время сдачи не указано";
    return parsed.toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  function renderTeacherHomeworkSubmissions(items, mode = "submitted") {
    if (!items.length) return "";
    const waitingOnly = mode === "waiting";
    const title = waitingOnly
      ? `${items.length} ${items.length === 1 ? "работа ждёт" : "работ ждут"} проверки`
      : `${items.length} ${items.length === 1 ? "сданная работа" : "сданных работ"}`;
    return `<section class="teacher-homework-submission-queue">
      <header><div><span>${waitingOnly ? "Требуют внимания" : "История сдач"}</span><h3>${title}</h3></div><b>${items.length}</b></header>
      <div>${items.map((item) => {
        const submittedAt = item.submittedAt || item.attempts[0]?.timestamp;
        const progress = isPdfHomework(item.assignment) ? "PDF" : `${item.progress.completed}/${item.progress.total} заданий`;
        const checked = Boolean(item.review);
        const result = checked ? ` · ${homeworkScoreText(item.review)}` : "";
        return `<article class="${checked ? "is-reviewed" : "is-waiting"}">
          <span class="teacher-homework-submission-status ${checked ? "is-reviewed" : "is-waiting"}">${checked ? (item.review.automatic ? "Автопроверка" : "Проверено") : "На проверке"}</span>
          <div><b>${escapeHtml(item.student?.name || "Ученик")}</b><span>${escapeHtml(item.assignment.title || "Домашняя работа")}</span><small>${escapeHtml(homeworkSubmittedLabel(submittedAt))} · ${escapeHtml(progress + result)}</small></div>
          <button class="student-primary" type="button" data-review-homework="${escapeHtml(item.assignment.id)}" data-review-student="${escapeHtml(item.studentId)}">${checked ? "Посмотреть" : "Проверить"}</button>
        </article>`;
      }).join("")}</div>
    </section>`;
  }

  function renderTeacherHomeworkQueue(queue) {
    return renderTeacherHomeworkSubmissions(queue, "waiting");
  }

  function renderHomeDashboard() {
    window.TochkaSeasonUI?.renderHome();
    window.TochkaProgressUI?.renderHome();
    const priority = $("#studentHomePriority");
    const results = $("#studentHomeResults");
    const priorityLabel = $("#homePriorityLabel");
    const resultsLabel = $("#homeResultsLabel");
    const resultsSummary = $("#homeResultsSummary");
    const action = $("#homePriorityAction");
    if (!priority || !results || !action) return;

    const assignments = sortedHomeworkAssignments();
    if (isTeacher) {
      const queue = teacherHomeworkQueue();
      const targetStudents = new Set(assignments.flatMap((assignment) => assignmentStudentIds(assignment))).size;
      const overdue = assignments.filter((assignment) => teacherHomeworkMatches(assignment, "overdue")).length;
      if (priorityLabel) priorityLabel.textContent = "Домашние задания";
      if (resultsLabel) resultsLabel.textContent = "Очередь на проверку";
      action.textContent = "Создать ДЗ";
      if (resultsSummary) resultsSummary.textContent = queue.length ? `${queue.length} ждут` : "Очередь пуста";
      priority.innerHTML = `
        <div class="home-dashboard-metrics">
          <div><b>${assignments.length}</b><span>активных ДЗ</span></div>
          <div><b>${queue.length}</b><span>ждут проверки</span></div>
          <div><b>${targetStudents}</b><span>учеников получили</span></div>
          <div><b>${overdue}</b><span>срок прошёл</span></div>
        </div>
        <div class="home-dashboard-list">
          ${assignments.length ? assignments.slice(0, 3).map((assignment) => {
            const submissions = assignmentStudentSubmissions(assignment);
            const waiting = submissions.filter((item) => item.ready && !item.review).length;
            const checked = submissions.filter((item) => item.review).length;
            return `<div class="home-dashboard-row">
              <span><b>${escapeHtml(assignment.title || "Домашняя работа")}</b><small>${escapeHtml(homeworkSourceLabel(assignment))} · ${escapeHtml(homeworkDeadlineState(assignment.dueDate).label)}</small></span>
              <strong>${waiting ? `${waiting} проверить` : submissions.length ? `${checked}/${submissions.length} проверено` : "В группе нет учеников"}</strong>
              ${submissions.length ? `<button type="button" data-review-homework="${escapeHtml(assignment.id)}">${waiting ? "Проверить" : "Открыть"}</button>` : '<button type="button" data-student-tab="teacher">Добавить учеников</button>'}
            </div>`;
          }).join("") : `<div class="home-dashboard-empty"><b>Начните с первого назначения</b><span>Выберите курс, отметьте задачи и укажите, кому их выдать.</span></div>`}
        </div>`;
      results.innerHTML = queue.length ? queue.slice(0, 4).map((item) => `
        <div class="home-result-row">
          <span class="home-result-mark is-wait">${item.pendingManual ? "Р" : "ДЗ"}</span>
          <span><b>${escapeHtml(item.student?.name || "Ученик")}</b><small>${escapeHtml(item.assignment.title || "Домашняя работа")} · сдано ${escapeHtml(homeworkSubmittedLabel(item.submittedAt || item.attempts[0]?.timestamp))}</small></span>
          <button type="button" data-review-homework="${escapeHtml(item.assignment.id)}" data-review-student="${escapeHtml(item.studentId)}">Проверить</button>
        </div>`).join("") : `<div class="home-dashboard-empty"><b>Работ на проверку нет</b><span>Здесь появятся сданные ДЗ и решения с фотографиями.</span></div>`;
      return;
    }

    const submissions = assignments.map((assignment) => ({ assignment, ...assignmentSubmissionForStudent(assignment, user?.id) }));
    const next = submissions.find((item) => !item.review && !item.ready)
      || submissions.find((item) => !item.review);
    if (priorityLabel) priorityLabel.textContent = "Ближайшее домашнее задание";
    if (resultsLabel) resultsLabel.textContent = "Мои результаты";
    action.textContent = "Все ДЗ";
    if (next) {
      const pdfHomework = isPdfHomework(next.assignment);
      const deadline = next.review
        ? { className: "is-complete", label: "Проверено" }
        : next.ready
          ? { className: "is-submitted", label: "Ждёт проверки" }
          : homeworkDeadlineState(next.assignment.dueDate);
      const priorityPercent = next.ready && !next.review ? 100 : next.progress.percent;
      const progressLabel = next.ready && !next.review
        ? "Ответ отправлен преподавателю"
        : pdfHomework
          ? "Решение ещё не отправлено"
          : `${next.progress.completed} из ${next.progress.total} выполнено`;
      const progressValue = next.review
        ? homeworkScoreText(next.review)
        : next.ready
          ? "На проверке"
          : `${next.progress.percent}%`;
      priority.innerHTML = `
        <div class="home-priority-heading">
          <span class="student-homework-deadline ${deadline.className}">${escapeHtml(deadline.label)}</span>
          <small>${escapeHtml(homeworkSourceLabel(next.assignment))}</small>
        </div>
        <h2>${escapeHtml(next.assignment.title || "Домашняя работа")}</h2>
        ${next.assignment.note ? `<p>${escapeHtml(next.assignment.note)}</p>` : ""}
        ${pdfHomework ? `<div class="homework-pdf-file"><span>PDF</span><div><b>${escapeHtml(next.assignment.pdf?.name || "homework.pdf")}</b><small>${escapeHtml(homeworkPdfSize(next.assignment))}</small></div></div>` : ""}
        <div class="home-priority-progress-copy"><span>${escapeHtml(progressLabel)}</span><b>${escapeHtml(progressValue)}</b></div>
        <div class="student-homework-progress"><i style="width:${priorityPercent}%"></i></div>
        <div class="home-priority-actions">
          ${pdfHomework
            ? `<button class="student-primary" type="button" data-open-homework-pdf="${escapeHtml(next.assignment.id)}">Открыть PDF</button>${!next.review && !next.ready ? `<button class="student-secondary" type="button" data-submit-homework-pdf="${escapeHtml(next.assignment.id)}">Сдать работу</button>` : ""}`
            : `<button class="student-primary" type="button" data-open-homework="${escapeHtml(next.assignment.id)}">${next.review || next.ready ? "Посмотреть работу" : (next.progress.completed ? "Продолжить" : "Начать ДЗ")}</button>`}
          <span>${escapeHtml(next.state.label)}</span>
        </div>`;
    } else {
      const repeat = submissions.filter(item => item.review && Number(item.review.points) < Number(item.review.maxPoints)).sort((a, b) => new Date(b.review.checkedAt) - new Date(a.review.checkedAt))[0];
      priority.innerHTML = repeat
        ? `<div class="home-dashboard-empty is-large"><b>Есть задания для повторения</b><span>${escapeHtml(repeat.assignment.title)} · ${homeworkScoreText(repeat.review)}</span><p>${escapeHtml(repeat.review.comment || "Вернитесь к заданиям с ошибками.")}</p><button class="student-secondary" type="button" ${isPdfHomework(repeat.assignment) ? 'data-show-homework-result' : `data-open-homework="${escapeHtml(repeat.assignment.id)}"`}>Разобрать ошибки</button></div>`
        : `<div class="home-dashboard-empty is-large"><b>${submissions.length ? "Всё сдано" : "Домашних заданий пока нет"}</b><span>${submissions.length ? "Можно отдохнуть или потренироваться в курсах." : "Ожидаем работу от преподавателя."}</span><button class="student-secondary" type="button" data-student-tab="tasks">Открыть курсы</button></div>`;
    }

    const reviewed = homeworkAssignmentsForUser().map(assignment => ({ assignment, ...assignmentSubmissionForStudent(assignment, user?.id) })).filter((item) => item.review).sort((a, b) => new Date(b.review.checkedAt || 0) - new Date(a.review.checkedAt || 0));
    const diagnostic = typeof auth?.diagnosticsFor === "function" ? auth.diagnosticsFor(user?.id)[0] : null;
    const attempts = typeof auth?.attemptsFor === "function" ? auth.attemptsFor(user?.id).filter((item) => item.correct !== null) : [];
    const accuracy = attempts.length ? Math.round(attempts.filter((item) => item.correct).length / attempts.length * 100) : null;
    if (resultsSummary) {
      resultsSummary.textContent = reviewed[0] ? homeworkScoreText(reviewed[0].review) : (diagnostic ? `${diagnostic.totalPercent}%` : "Пока нет оценок");
    }
    const resultRows = [
      ...reviewed.slice(0, 2).map((item) => ({
        mark: "ДЗ",
        assignmentId: item.assignment.id,
        title: item.assignment.title || "Домашняя работа",
        meta: `Проверено ${new Date(item.review.checkedAt || Date.now()).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}`,
        value: `${item.review.points}/${item.review.maxPoints}`,
        tone: "is-good"
      })),
      ...(diagnostic ? [{ mark: "ОГЭ", title: "Последняя диагностика", meta: `${diagnostic.totalCorrect || 0} верных ответов`, value: `${diagnostic.totalPercent || 0}%`, tone: "is-blue" }] : []),
      ...(accuracy !== null ? [{ mark: "%", title: "Точность решений", meta: `${attempts.length} проверенных попыток`, value: `${accuracy}%`, tone: accuracy >= 70 ? "is-good" : "is-wait" }] : [])
    ].slice(0, 4);
    results.innerHTML = resultRows.length ? resultRows.map((row) => `
      <div class="home-result-row">
        <span class="home-result-mark ${row.tone}">${escapeHtml(row.mark)}</span>
        <span><b>${escapeHtml(row.title)}</b><small>${escapeHtml(row.meta)}</small></span>
        ${row.assignmentId ? `<button type="button" data-show-homework-result="${escapeHtml(row.assignmentId)}" aria-label="Результат: ${escapeHtml(row.title)}">${escapeHtml(row.value)}</button>` : `<strong>${escapeHtml(row.value)}</strong>`}
      </div>`).join("") : `<div class="home-dashboard-empty"><b>Результаты появятся здесь</b><span>После проверки ДЗ вы увидите баллы и комментарий преподавателя.</span><button type="button" data-student-tab="diagnostic">Пройти диагностику</button></div>`;
  }

  function renderGreeting() {
    const openCount = availableCourses.length;
    const todayEvents = eventsForDate(toDateKey(today)).length;
    const homeworkAssignments = sortedHomeworkAssignments();
    $("#studentToday").textContent = ruDate.format(today).replace(/^./, (letter) => letter.toUpperCase());
    $("#studentGreeting").textContent = `Добрый день, ${userName}`;
    if (isTeacher) {
      const queueCount = teacherHomeworkQueue().length;
      $("#studentSubline").textContent = `На проверке: ${queueCount} · Домашние задания: ${homeworkAssignments.length} · Занятия сегодня: ${todayEvents}`;
    } else {
      const activeCount = homeworkAssignments.filter((assignment) => {
        const submission = assignmentSubmissionForStudent(assignment, user?.id);
        return !submission.review && !submission.ready;
      }).length;
      const latestReview = homeworkAssignmentsForUser().map((assignment) => homeworkReviewForStudent(assignment, user?.id)).filter(Boolean).sort((a, b) => new Date(b.checkedAt || 0) - new Date(a.checkedAt || 0))[0];
      const resultCopy = latestReview ? `последняя оценка ${latestReview.points}/${latestReview.maxPoints}` : `${openCount} доступных курсов`;
      $("#studentSubline").textContent = `${activeCount} ДЗ к выполнению · ${todayEvents} занятий сегодня · ${resultCopy}.`;
    }
    $("#sidebarCourseCount").textContent = `${openCount} курсов`;
    if (!isTeacher) $$("[data-teacher-link]").forEach((node) => node.remove());
    const accountAction = $("a.student-round-action");
    if (accountAction && isTeacherPreview) {
      accountAction.textContent = "↩";
      accountAction.href = "index.html?tab=teacher";
      accountAction.dataset.returnTeacherPreview = "";
      accountAction.setAttribute("aria-label", "Вернуться в режим преподавателя");
      accountAction.title = "Вернуться к преподавателю";
    }
  }

  function renderCourses() {
    const list = $("#studentCourseList");
    const visible = programCourses();
    list.innerHTML = visible.map((course) => {
      const progress = courseProgress(course);
      const total = courseTasks(course).length || course.tests || 0;
      return `
        <a class="student-course-row" href="courses/${course.slug}/index.html" data-course-search="${escapeHtml(normalizeCourseTitle(course).toLowerCase())}">
          <span class="student-course-icon">${escapeHtml(course.symbol || "•")}</span>
          <span class="student-course-copy">
            <b>${escapeHtml(normalizeCourseTitle(course))}</b>
            <small>${total.toLocaleString("ru-RU")} заданий · ${progress}% пройдено</small>
            <i><em style="width:${Math.max(2, progress)}%"></em></i>
          </span>
          <strong>${progress}%</strong>
        </a>`;
    }).join("");
  }

  function renderToday() {
    const node = $("#studentTodayList");
    const todayKey = toDateKey(today);
    const todayRows = eventsForDate(todayKey).map(event => ({ event, date: todayKey }));
    const upcoming = [];
    for (let offset = 0; offset < 30 && upcoming.length < 4; offset += 1) {
      const date = toDateKey(addDays(today, offset));
      eventsForDate(date).forEach(event => upcoming.push({ event, date }));
    }
    const rows = todayRows.length ? todayRows : upcoming.slice(0, 4);
    const heading = node.closest(".student-focus-card")?.querySelector(".student-card-head > span");
    if (heading) heading.textContent = todayRows.length ? "Сегодня" : rows.length ? "Ближайшие занятия" : "Расписание";
    node.innerHTML = rows.length ? rows.map(item => renderCompactLesson(item.event, item.date)).join("") : `
      <div class="student-empty-state">
        <b>Занятий пока нет</b>
        <span>${isTeacher ? "Назначь первый урок, и он сразу появится у ученика." : "Когда преподаватель назначит урок, он появится здесь и в расписании."}</span>
        ${isTeacher ? '<button class="teacher-link" type="button" data-open-lesson-modal>Назначить занятие</button>' : ""}
      </div>`;
  }

  function renderCompactLesson(event, occurrenceDate = toDateKey(today)) {
    const course = courseBySlug(event.course);
    const student = studentById(event.studentId);
    const href = window.TochkaSchedule.safeUrl(event.link) || (course ? `courses/${course.slug}/index.html` : "tasks.html");
    const dateLabel = occurrenceDate === toDateKey(today) ? "" : fromDateKey(occurrenceDate).toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short" }).replace(".", "");
    const sourceDate = event.sourceDate || event.occurrenceDate || event.date;
    const displayTime = event.displayTime || event.time;
    return `
      <a class="student-lesson-row" data-open-lesson="${escapeHtml(event.id)}" data-lesson-date="${escapeHtml(sourceDate)}" href="${escapeHtml(href)}">
        <time>${escapeHtml(displayTime || "—")}<small>${escapeHtml(dateLabel ? `${dateLabel} · ${event.duration || "60 мин"}` : event.duration || "60 мин")}</small></time>
        <span><b>${escapeHtml(event.title || normalizeCourseTitle(course))}</b><small>${escapeHtml(isTeacher ? (student?.name || "Все ученики") : normalizeCourseTitle(course))}</small></span>
        <em>${event.link ? "звонок" : "план"}</em>
      </a>`;
  }

  function renderSchedule() {
    renderWeekStrip();
    renderLessonList();
    renderScheduleAside();
    renderScheduleModal();
    renderGreeting();
  }

  function startOfWeek(date) {
    const normalized = new Date(date);
    const day = (normalized.getDay() + 6) % 7;
    normalized.setDate(normalized.getDate() - day);
    normalized.setHours(0, 0, 0, 0);
    return normalized;
  }

  function addDays(date, days) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
  }

  function timeToMinutes(value) {
    const [hours, minutes] = String(value || "00:00").split(":").map((part) => Number(part) || 0);
    return hours * 60 + minutes;
  }

  function minutesToTime(minutes) {
    const normalized = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
    const hours = Math.floor(normalized / 60);
    const mins = normalized % 60;
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
  }

  function calendarSlot(dateKey, minutes) {
    const offset = Math.floor(minutes / (24 * 60));
    return { date: toDateKey(addDays(fromDateKey(dateKey), offset)), time: minutesToTime(minutes), minutes };
  }

  function durationToMinutes(value) {
    const number = Number(String(value || "").match(/\d+/)?.[0] || 60);
    return Math.max(15, Math.min(240, number || 60));
  }

  function formatWeekRange(weekStart) {
    const weekEnd = addDays(weekStart, 6);
    const first = weekStart.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
    const last = weekEnd.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
    return `${first} — ${last}`;
  }

  function formatSlotLabel(slot = activeScheduleSlot) {
    if (!slot?.date || !slot?.time) return "";
    const date = fromDateKey(slot.date);
    const dateLabel = date.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short" }).replace(".", "");
    return `${dateLabel} в ${slot.time}`;
  }

  function modalDefaults() {
    if (scheduleEditing?.id) {
      const source = readScheduleEvents().find(event => event.id === scheduleEditing.id);
      const occurrence = source && window.TochkaSchedule.occurrence(source, scheduleEditing.date || source.date);
      if (occurrence) return { ...occurrence, date: occurrence.occurrenceDate || occurrence.date, duration: String(durationToMinutes(occurrence.duration)) };
    }
    const slot = activeScheduleSlot || { date: selectedDate, time: "16:00" };
    return {
      date: slot.date || selectedDate,
      time: slot.time || "16:00",
      duration: String(slot.duration || 60)
    };
  }

  function renderWeekStrip() {
    const weekStart = startOfWeek(fromDateKey(selectedDate));
    const todayKey = toDateKey(today);
    const selected = fromDateKey(selectedDate).toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short" }).replace(".", "");
    $("#studentWeekStrip").innerHTML = `
      <div class="student-calendar-toolbar">
        <div class="student-calendar-nav">
          <button type="button" data-schedule-week-nav="${calendarView === "day" ? -1 : calendarView === "month" ? -28 : -7}" aria-label="Назад">‹</button>
          <button type="button" data-schedule-week-nav="${calendarView === "day" ? 1 : calendarView === "month" ? 28 : 7}" aria-label="Вперёд">›</button>
        </div>
        <button class="student-secondary" type="button" data-schedule-today>Сегодня</button>
        <div class="student-calendar-range">
          <b>${escapeHtml(calendarView === "week" ? formatWeekRange(weekStart) : fromDateKey(selectedDate).toLocaleDateString("ru-RU", calendarView === "month" ? {month:"long",year:"numeric"} : {day:"numeric",month:"long",year:"numeric"}))}</b>
        </div>
        <span class="student-timezone" title="Все занятия автоматически показаны по времени этого устройства">Время: ${escapeHtml(window.TochkaSchedule.timeZoneLabel(viewerTimeZone))}</span>
        <div class="student-calendar-actions">
          <input type="date" data-calendar-date value="${selectedDate}" aria-label="Перейти к дате">
          <div class="calendar-view-switch" role="group" aria-label="Вид календаря">${[["day","День"],["week","Неделя"],["month","Месяц"]].map(([value,label]) => `<button type="button" data-calendar-view="${value}" aria-pressed="${calendarView === value}">${label}</button>`).join("")}</div>
          ${isTeacher ? `
            <button class="student-secondary" type="button" data-copy-schedule-week>Копировать неделю</button>
            <button class="student-secondary" type="button" data-working-hours>Рабочие часы</button>
            <button class="student-primary" type="button" data-open-lesson-modal>+ Занятие</button>` : ""}
        </div>
      </div>${isTeacher ? `<div class="calendar-filters">
        <div class="calendar-filter-segments" role="group" aria-label="Экзамен">${[["all","Все"],["oge","ОГЭ"],["ege","ЕГЭ"]].map(([value,label]) => `<button type="button" data-schedule-filter="exam" data-value="${value}" aria-pressed="${scheduleFilters.exam === value}">${label}</button>`).join("")}</div>
        <select data-schedule-filter="kind" aria-label="Тип занятия"><option value="all">Все занятия</option><option value="individual" ${scheduleFilters.kind === "individual" ? "selected" : ""}>Индивидуальные</option><option value="group" ${scheduleFilters.kind === "group" ? "selected" : ""}>Групповые</option></select>
        <select data-schedule-filter="person" aria-label="Ученик или группа"><option value="">Все ученики и группы</option><optgroup label="Ученики">${students.map(student => `<option value="${escapeHtml(student.id)}" ${scheduleFilters.person === student.id ? "selected" : ""}>${escapeHtml(student.name)}</option>`).join("")}</optgroup><optgroup label="Группы">${groups.map(group => `<option value="${escapeHtml(group.id)}" ${scheduleFilters.person === group.id ? "selected" : ""}>${escapeHtml(group.name)}</option>`).join("")}</optgroup></select>
        <input type="search" data-schedule-search value="${escapeHtml(scheduleFilters.query)}" placeholder="Найти ученика или группу" aria-label="Поиск по расписанию">
      </div>` : ""}<div class="calendar-legend"><span><i></i>Штриховка — время вне ваших рабочих часов</span><span><b></b>Красная линия — текущее время</span></div>`;
  }

  function renderLessonList() {
    if (calendarView === "month") {
      const first = fromDateKey(selectedDate); first.setDate(1);
      const start = startOfWeek(first);
      $("#studentLessonList").innerHTML = `<div class="calendar-month">${["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map(day=>`<b>${day}</b>`).join("")}${Array.from({length:42},(_,i)=>{
        const date=addDays(start,i), key=toDateKey(date);
        return `<section class="calendar-month-day ${date.getMonth() !== first.getMonth() ? "is-outside" : ""} ${key === toDateKey(today) ? "is-today" : ""}"><button type="button" data-calendar-open-day="${key}">${date.getDate()}</button>${eventsForDate(key).map(event=>`<button type="button" class="calendar-month-event" data-open-lesson="${escapeHtml(event.id)}" data-lesson-date="${escapeHtml(event.sourceDate)}">${escapeHtml(event.displayTime)} ${escapeHtml(event.title || normalizeCourseTitle(courseBySlug(event.course)))}</button>`).join("")}</section>`;
      }).join("")}</div>`;
      return;
    }
    const weekStart = startOfWeek(fromDateKey(selectedDate));
    const days = calendarView === "day" ? [fromDateKey(selectedDate)] : Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
    const dayNames = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
    const weekEvents = days.flatMap(date => eventsForDate(toDateKey(date)));
    const startMinutes = Math.min(8 * 60, ...weekEvents.map(event => Math.floor(timeToMinutes(event.displayTime) / 60) * 60));
    const endMinutes = 25 * 60;
    const hourHeight = 72;
    const slotStep = 15;
    const slots = Array.from({ length: (endMinutes - startMinutes) / slotStep }, (_, index) => startMinutes + index * slotStep);
    const todayKey = toDateKey(today);
    const selectedKey = selectedDate;

    const timeRail = Array.from({ length: (endMinutes - startMinutes) / 60 + 1 }, (_, index) => {
      const minutes = startMinutes + index * 60;
      return `<span style="top:${index * hourHeight}px">${minutesToTime(minutes)}</span>`;
    }).join("");

    const columns = days.map((date, index) => {
      const key = toDateKey(date);
      const nextKey = toDateKey(addDays(date, 1));
      const dayEvents = [
        ...eventsForDate(key).filter(event => timeToMinutes(event.displayTime) >= startMinutes).map(event => ({ ...event, calendarMinutes: timeToMinutes(event.displayTime), occurrenceKey: event.sourceDate })),
        ...eventsForDate(nextKey).filter(event => timeToMinutes(event.displayTime) < 60).map(event => ({ ...event, calendarMinutes: timeToMinutes(event.displayTime) + 24 * 60, occurrenceKey: event.sourceDate }))
      ].sort((a, b) => a.calendarMinutes - b.calendarMinutes);
      const working = readWorkingHours()[((date.getDay() + 6) % 7) + 1];
      const nonWorking = !working ? `<div class="calendar-nonworking is-all"></div>` : (() => { const from=timeToMinutes(working[0]); let to=timeToMinutes(working[1]); if(to<=from)to+=24*60; return `<div class="calendar-nonworking" style="top:0;height:${Math.max(0,(from-startMinutes)/60*hourHeight)}px"></div><div class="calendar-nonworking" style="top:${Math.max(0,(to-startMinutes)/60*hourHeight)}px;bottom:0"></div>`; })();
      const slotButtons = slots.map((minutes) => {
        const slot = calendarSlot(key, minutes), time = slot.time;
        const active = activeScheduleSlot?.date === slot.date && activeScheduleSlot?.time === time;
        return `
          <div class="student-calendar-slot${active ? " is-active" : ""}" role="button" tabindex="0" data-calendar-slot data-slot-date="${slot.date}" data-slot-calendar-date="${key}" data-slot-minutes="${minutes}" data-slot-time="${time}" aria-label="${escapeHtml(`Слот ${time}`)}">
            <span>${time}</span>
          </div>`;
      }).join("");
      const slotPopover = (activeScheduleSlot?.calendarDate || activeScheduleSlot?.date) === key ? (() => {
        const logicalMinutes = activeScheduleSlot.logicalMinutes ?? timeToMinutes(activeScheduleSlot.time);
        const top = Math.max(0, ((logicalMinutes - startMinutes) / 60) * hourHeight);
        return `
          <div class="student-slot-popover" role="dialog" aria-label="Действия со слотом" style="top:${top}px">
            <button class="student-slot-close" type="button" data-close-slot-popover aria-label="Закрыть">×</button>
            <b>${escapeHtml(formatSlotLabel())}</b>
            ${isTeacher ? `
              <button class="student-primary" type="button" data-open-lesson-modal>+ Добавить занятие</button>
              ` : `<span>Свободное время</span>`}
          </div>`;
      })() : "";
      const positions = new Map();
      let cluster = [], lanes = [], clusterEnd = -1;
      const finishCluster = () => cluster.forEach(id => positions.get(id).count = lanes.length);
      for (const event of dayEvents) {
        const start = event.calendarMinutes, end = start + Math.max(38, durationToMinutes(event.duration));
        if (start >= clusterEnd) { finishCluster(); cluster = []; lanes = []; clusterEnd = -1; }
        let lane = lanes.findIndex(value => value <= start);
        if (lane < 0) lane = lanes.length;
        lanes[lane] = end; cluster.push(event.id); clusterEnd = Math.max(clusterEnd, end);
        positions.set(event.id, { lane, count: 1 });
      }
      finishCluster();
      const eventCards = dayEvents.map((event) => {
        const position = positions.get(event.id);
        const course = courseBySlug(event.course);
        const top = Math.max(0, ((event.calendarMinutes - startMinutes) / 60) * hourHeight);
        const height = Math.max(36, (durationToMinutes(event.duration) / 60) * hourHeight - 4);
        const exam = event.examType || (String(event.course || "").startsWith("ege-") ? "ege" : "oge");
        const status = event.statusByDate?.[event.occurrenceKey] || event.status || "planned";
        return `
          <article class="student-calendar-event is-${exam} ${event.participantType === "group" ? "is-group" : "is-individual"} is-status-${status}" draggable="${isTeacher}" data-calendar-event="${escapeHtml(event.id)}" data-lesson-date="${event.occurrenceKey}" style="top:${top}px;height:${height}px;left:calc(${position.lane * 100 / position.count}% + 3px);width:calc(${100 / position.count}% - 6px);right:auto">
            <time>${escapeHtml(event.displayTime || "—")}–${minutesToTime(timeToMinutes(event.displayTime) + durationToMinutes(event.duration))}</time>
            <button class="student-calendar-event-title" type="button" data-open-lesson="${escapeHtml(event.id)}" data-lesson-date="${event.occurrenceKey}">${escapeHtml(event.title || normalizeCourseTitle(course))}</button>
            <span>${escapeHtml(isTeacher ? `${scheduleParticipantLabel(event)} · ${exam.toUpperCase()}` : normalizeCourseTitle(course))}</span>
            ${isTeacher ? `<button class="calendar-event-resize" type="button" data-resize-event="${escapeHtml(event.id)}" data-lesson-date="${event.occurrenceKey}" aria-label="Изменить длительность"></button>` : ""}
          </article>`;
      }).join("");
      return `
        <section class="student-calendar-day${key === todayKey ? " is-today" : ""}${key === selectedKey ? " is-selected" : ""}">
          <button class="student-calendar-day-head" type="button" data-schedule-date="${key}">
            <span>${dayNames[(date.getDay()+6)%7]}</span>
            <b>${date.getDate()}</b>
          </button>
          <div class="student-calendar-day-body" data-calendar-date-body="${key}" data-calendar-start="${startMinutes}" style="--calendar-hours:${(endMinutes - startMinutes) / 60};--hour-height:${hourHeight}px">
            ${slotButtons}
            ${isTeacher ? nonWorking : ""}
            ${slotPopover}
            ${eventCards}
            ${key === (today.getHours() < 1 ? toDateKey(addDays(today, -1)) : todayKey) ? (() => { const nowMinutes=today.getHours()*60+today.getMinutes()+(today.getHours()<1?24*60:0); return nowMinutes>=startMinutes&&nowMinutes<endMinutes?`<div class="calendar-now" style="top:${(nowMinutes-startMinutes)/60*hourHeight}px"></div>`:""; })() : ""}
          </div>
        </section>`;
    }).join("");

    $("#studentLessonList").innerHTML = `
      <div class="student-calendar-week ${calendarView === "day" ? "is-day-view" : ""}" style="--calendar-hours:${(endMinutes - startMinutes) / 60};--hour-height:${hourHeight}px">
        <aside class="student-calendar-times">
          <span></span>
          <div>${timeRail}</div>
        </aside>
        ${columns}
      </div>`;
  }

  function renderScheduleAside() {
    const aside = $('[data-student-panel="schedule"] .student-note-card');
    if (!aside) return;
    const rows = eventsForDate(selectedDate);
    const title = fromDateKey(selectedDate).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
    if (!isTeacher) {
      aside.innerHTML = `
        <span>Расписание ученика</span>
        <h2>Занятия появляются здесь сразу после назначения.</h2>
        <p>Если преподаватель добавит ссылку на звонок, она будет показана прямо в карточке занятия.</p>
        <button class="student-secondary" type="button" data-student-tab="tasks">Открыть задания</button>`;
      return;
    }

    aside.innerHTML = `
      <span>День в расписании</span>
      <h2>${escapeHtml(title)}</h2>
      <p>${rows.length ? `${rows.length} ${rows.length === 1 ? "занятие" : "занятия"} в выбранный день.` : "Свободный день. Нажми на время в сетке и добавь занятие."}</p>
      <div class="student-schedule-mini-list">
        ${rows.length ? rows.map((event) => {
          const course = courseBySlug(event.course);
          const student = studentById(event.studentId);
          return `<article>
            <time>${escapeHtml(event.displayTime || "—")}</time>
            <div><b>${escapeHtml(event.title || normalizeCourseTitle(course))}</b><span>${escapeHtml(student?.name || "Все ученики")}</span></div>
            ${isTeacher ? `<button type="button" data-delete-event="${escapeHtml(event.id)}" data-lesson-date="${escapeHtml(event.sourceDate)}" aria-label="Удалить занятие">×</button>` : ""}
          </article>`;
        }).join("") : `<div class="student-empty-state"><b>Занятий нет</b><span>Кликни по нужному времени на сетке.</span></div>`}
      </div>
      <button class="student-primary" type="button" data-open-lesson-modal>+ Добавить занятие</button>`;
  }

  function renderScheduleModal() {
    const panel = $('[data-student-panel="schedule"]');
    if (!panel) return;
    panel.querySelector(".schedule-modal-backdrop")?.remove();
    if (!scheduleModalOpen) return;
    const defaults = modalDefaults();
    const modal = document.createElement("dialog");
    modal.className = "schedule-modal-backdrop";
    modal.setAttribute("aria-label", "Запланировать занятие");
    modal.innerHTML = `
      <section class="schedule-modal" role="dialog" aria-modal="true" aria-label="Запланировать занятие">
        <button class="schedule-modal-close" type="button" data-close-schedule-modal aria-label="Закрыть">×</button>
        <div class="schedule-modal-head">
          <span>▦</span>
          <h2>${scheduleEditing ? "Редактировать занятие" : "Новое занятие"}</h2>
        </div>
        <form class="schedule-add-form schedule-lesson-form" id="scheduleAddForm">
          <div class="schedule-type-switch" role="group" aria-label="Тип занятия">
            <label><input type="radio" name="repeatType" value="once" ${!window.TochkaSchedule.recurrence(defaults) ? "checked" : ""}><span>Разовое занятие</span></label>
            <label><input type="radio" name="repeatType" value="regular" ${window.TochkaSchedule.recurrence(defaults) ? "checked" : ""}><span>Регулярное занятие</span></label>
          </div>
          <div class="schedule-form-grid">
            <div class="schedule-form-main">
              <div class="schedule-choice-row"><b>Тип</b><label><input type="radio" name="participantType" value="individual" ${defaults.participantType !== "group" ? "checked" : ""}> Индивидуальное</label><label><input type="radio" name="participantType" value="group" ${defaults.participantType === "group" ? "checked" : ""}> Групповое</label></div>
              <label class="schedule-student-field"><b>Ученик</b><select name="studentId">${students.length ? students.map((student) => `<option value="${escapeHtml(student.id)}" ${defaults.studentId === student.id ? "selected" : ""}>${escapeHtml(student.name)}${student.className ? ` · ${escapeHtml(student.className)}` : ""}</option>`).join("") : '<option value="all">Все ученики</option>'}</select></label>
              <label class="schedule-group-field" ${defaults.participantType === "group" ? "" : "hidden"}><b>Группа</b><select name="groupId">${groups.map(group => `<option value="${escapeHtml(group.id)}" ${defaults.groupId === group.id ? "selected" : ""}>${escapeHtml(group.name)} · ${(group.studentIds || []).length} учеников</option>`).join("")}</select></label>
              <div class="schedule-choice-row"><b>Экзамен</b><label><input type="radio" name="examType" value="oge" ${(defaults.examType || (String(defaults.course || "").startsWith("ege-") ? "ege" : "oge")) === "oge" ? "checked" : ""}> ОГЭ</label><label><input type="radio" name="examType" value="ege" ${(defaults.examType || (String(defaults.course || "").startsWith("ege-") ? "ege" : "oge")) === "ege" ? "checked" : ""}> ЕГЭ</label></div>
              <label><b>Название</b><input name="title" value="${escapeHtml(defaults.title || "")}" placeholder="Математика"></label>
              <div class="schedule-two-fields">
                <label><b>Дата</b><input name="date" type="date" value="${escapeHtml(defaults.date)}" required></label>
                <label><b>Время</b><input name="time" type="time" value="${escapeHtml(defaults.time)}" required></label>
              </div>
              <p class="schedule-timezone-note">Часовой пояс: ${escapeHtml(window.TochkaSchedule.timeZoneLabel(defaults.timezone || viewerTimeZone))}</p>
              <section class="schedule-recurrence" data-repeat-until ${window.TochkaSchedule.recurrence(defaults) ? "" : "hidden"}>
                <div class="schedule-two-fields"><label><b>Повторять</b><select name="recurrenceFrequency"><option value="daily">Каждый день</option><option value="weekly" ${(defaults.recurrence?.frequency || "weekly") === "weekly" ? "selected" : ""}>Каждую неделю</option><option value="monthly" ${defaults.recurrence?.frequency === "monthly" ? "selected" : ""}>Каждый месяц</option></select></label><label><b>Интервал</b><input name="recurrenceInterval" type="number" min="1" max="52" value="${escapeHtml(defaults.recurrence?.interval || 1)}"></label></div>
                <div class="schedule-weekdays"><b>Дни недели</b>${[[1,"ПН"],[2,"ВТ"],[3,"СР"],[4,"ЧТ"],[5,"ПТ"],[6,"СБ"],[7,"ВС"]].map(([value,label]) => `<label><input type="checkbox" name="recurrenceWeekday" value="${value}" ${(defaults.recurrence?.weekdays || [((fromDateKey(defaults.date).getDay()+6)%7)+1]).includes(value) ? "checked" : ""}><span>${label}</span></label>`).join("")}</div>
                <div class="schedule-two-fields"><label><b>Закончить</b><select name="recurrenceEnd"><option value="never">Никогда</option><option value="date" ${(defaults.recurrence?.until || defaults.repeatUntil) ? "selected" : ""}>До даты</option><option value="count" ${defaults.recurrence?.count ? "selected" : ""}>После занятий</option></select></label><label><b>Дата / количество</b><span class="schedule-end-fields"><input name="repeatUntil" type="date" min="${escapeHtml(defaults.date)}" value="${escapeHtml(defaults.recurrence?.until || defaults.repeatUntil || toDateKey(addDays(fromDateKey(defaults.date), 84)))}"><input name="recurrenceCount" type="number" min="1" max="500" value="${escapeHtml(defaults.recurrence?.count || 12)}"></span></label></div>
              </section>
              <label><b>Длительность, мин</b><input name="duration" type="number" min="15" max="240" step="15" value="${escapeHtml(defaults.duration)}" required></label>
              <label><b>Заметка (видна ученику)</b><textarea name="publicNote" placeholder="Что разобрали / план">${escapeHtml(defaults.publicNote || "")}</textarea></label>
              <label><b>Заметка (только для учителя)</b><textarea name="privateNote" placeholder="Видно только вам — ученик и родители не увидят">${escapeHtml(defaults.privateNote || "")}</textarea></label>
              <label><b>Курс</b><select name="course">${courses.map((course) => `<option value="${escapeHtml(course.slug)}" ${defaults.course === course.slug ? "selected" : ""}>${escapeHtml(normalizeCourseTitle(course))}</option>`).join("")}</select></label>
              <label><b>Ссылка на звонок</b><input name="link" type="url" value="${escapeHtml(defaults.link || "")}" placeholder="https://..."></label>
              <label><b>Напомнить</b><select name="reminders" multiple size="3"><option value="1440">За 24 часа</option><option value="120" selected>За 2 часа</option><option value="30" selected>За 30 минут</option></select></label>
            </div>
            <div class="schedule-form-extra">
              <section>
                <b>Материалы к уроку</b>
                <label><span>PDF и фотографии</span><input name="lessonFiles" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" multiple></label>
                <label><span>Ссылки на другие ресурсы</span><input name="resourceLink" type="url" placeholder="https://..."></label>
                <label><span>Название ссылки</span><input name="resourceTitle" placeholder="Название (необязательно)"></label>
              </section>
            </div>
          </div>
          <div class="schedule-modal-actions">
            <p class="schedule-form-message">${students.length ? "" : "Учеников пока нет. Добавьте их в разделе «Ученики»."}</p>
            <button class="student-secondary" type="button" data-close-schedule-modal>Отмена</button>
            <button class="student-primary" type="submit">Сохранить</button>
          </div>
        </form>
      </section>`;
    panel.appendChild(modal);
    modal.addEventListener("cancel", event => {
      event.preventDefault();
      if (modal.querySelector("form")?.dataset.saving) return;
      scheduleModalOpen = false;
      renderSchedule();
    });
    modal.showModal();
  }

  async function saveScheduleEvent(form) {
    if (!isTeacher || form.dataset.saving) return;
    const data = new FormData(form);
    const course = courseBySlug(data.get("course"));
    const durationRaw = String(data.get("duration") || "60").trim();
    const existing = scheduleEditing?.id ? readScheduleEvents().find(item => item.id === scheduleEditing.id) : null;
    const regular = data.get("repeatType") === "regular";
    const endType = String(data.get("recurrenceEnd") || "never");
    const event = {
      ...(existing || {}),
      id: existing?.id || `lesson-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: String(data.get("date") || selectedDate),
      time: String(data.get("time") || ""),
      duration: /^\d+$/.test(durationRaw) ? `${durationRaw} мин` : durationRaw,
      participantType: String(data.get("participantType") || "individual"),
      studentId: String(data.get("studentId") || "all"),
      groupId: String(data.get("groupId") || ""),
      course: String(data.get("course") || courses[0]?.slug || ""),
      examType: String(data.get("examType") || "oge"),
      title: String(data.get("title") || "").trim() || normalizeCourseTitle(course),
      link: String(data.get("link") || "").trim(),
      repeatType: regular ? "regular" : "once",
      repeatUntil: regular && endType === "date" ? String(data.get("repeatUntil") || "") : "",
      recurrence: regular ? {
        frequency: String(data.get("recurrenceFrequency") || "weekly"),
        interval: Math.max(1, Number(data.get("recurrenceInterval") || 1)),
        weekdays: data.getAll("recurrenceWeekday").map(Number),
        until: endType === "date" ? String(data.get("repeatUntil") || "") : "",
        count: endType === "count" ? Math.max(1, Number(data.get("recurrenceCount") || 1)) : 0
      } : null,
      reminders: data.getAll("reminders").map(Number),
      publicNote: String(data.get("publicNote") || "").trim(),
      privateNote: String(data.get("privateNote") || "").trim(),
      resourceLink: String(data.get("resourceLink") || "").trim(),
      resourceTitle: String(data.get("resourceTitle") || "").trim(),
      test: String(data.get("test") || "").trim(),
      homeworkDeadline: String(data.get("homeworkDeadline") || "").trim(),
      homeworkComment: String(data.get("homeworkComment") || "").trim(),
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    event.timezone = window.TochkaSchedule.timeZoneOf(existing || viewerTimeZone);
    const localStart = window.TochkaSchedule.instantFor(event.date, event.time, event.timezone);
    if (!localStart) {
      form.querySelector(".schedule-form-message").textContent = "Такого времени нет в выбранном часовом поясе";
      return;
    }
    event.startAt = localStart.toISOString();
    event.endAt = new Date(localStart.getTime() + durationToMinutes(event.duration) * 60000).toISOString();
    const saved = [];
    const picked = Array.from(form.elements.lessonFiles.files || []);
    try {
      window.TochkaSchedule.validate([event]);
      if (event.participantType === "group") {
        if (!groups.some(group => group.id === event.groupId)) throw new Error("Сначала выберите существующую группу");
        event.studentId = "";
      } else if (!students.some(student => student.id === event.studentId)) throw new Error("Сначала добавьте ученика в разделе «Ученики»");
      if (event.recurrence?.frequency === "weekly" && !event.recurrence.weekdays.length) throw new Error("Выберите хотя бы один день недели");
      const conflictRow = recurringConflicts(event, existing?.id || "");
      if (conflictRow) {
        const conflict = window.TochkaSchedule.viewerOccurrence(conflictRow.event, viewerTimeZone) || conflictRow.event;
        const conflictTime = conflict.displayTime || conflict.time;
        const label = `${conflict.title || "Занятие"}, ${conflictTime}–${minutesToTime(timeToMinutes(conflictTime) + durationToMinutes(conflict.duration))}`;
        if (!confirm(`На ${conflictRow.date} уже назначено занятие:\n\n${label}\n\nВсё равно сохранить?`)) throw new Error("Выберите другое свободное время");
      }
      if (picked.length > 10 || picked.reduce((sum, file) => sum + file.size, 0) > 25 * 1024 * 1024) throw new Error("До 10 файлов общим размером 25 МБ");
      for (const file of picked) await homeworkFiles.validateSolution(file);
      form.dataset.saving = "true";
      form.querySelectorAll("button, input, select, textarea").forEach(node => { node.disabled = true; });
      for (const file of picked) saved.push(await homeworkFiles.saveSolution(file));
      event.files = picked.length ? saved : (existing?.files || []);
      const events = readScheduleEvents();
      if (existing) {
        const index = events.findIndex(item => item.id === existing.id);
        let scope = "all";
        if (window.TochkaSchedule.recurrence(existing) && scheduleEditing?.date) scope = seriesScope("Изменить занятие");
        if (scope === "one") {
          events[index] = { ...existing, exceptions: { ...(existing.exceptions || {}), [scheduleEditing.date]: { status: event.date !== scheduleEditing.date ? "moved" : "changed", date: event.date, time: event.time, duration: event.duration, title: event.title, link: event.link, publicNote: event.publicNote, privateNote: event.privateNote } }, updatedAt: new Date().toISOString() };
        } else if (scope === "following") {
          events[index] = { ...existing, recurrence: { ...window.TochkaSchedule.recurrence(existing), until: previousDate(scheduleEditing.date) }, repeatUntil: previousDate(scheduleEditing.date), updatedAt: new Date().toISOString() };
          events.push({ ...event, id: `lesson-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, date: event.date || scheduleEditing.date, exceptions: {}, attendance: {}, createdAt: new Date().toISOString() });
        } else events[index] = event;
      } else events.push(event);
      await writeScheduleEvents(events);
    } catch (error) {
      for (const file of saved) await homeworkFiles.remove(file.id).catch(() => {});
      delete form.dataset.saving;
      form.querySelectorAll("button, input, select, textarea").forEach(node => { node.disabled = false; });
      form.querySelector(".schedule-form-message").textContent = error.message;
      return;
    }
    selectedDate = event.date;
    activeScheduleSlot = null;
    scheduleModalOpen = false;
    scheduleEditing = null;
    renderSchedule();
    renderToday();
    renderGreeting();
    window.TochkaStudentProfile?.tick(true);
  }

  function seriesScope(action) {
    const answer = prompt(`${action}: 1 — только это занятие, 2 — это и следующие, 3 — всю серию`, "1");
    return answer === "3" ? "all" : answer === "2" ? "following" : "one";
  }

  function previousDate(dateKey) { return toDateKey(addDays(fromDateKey(dateKey), -1)); }

  function nextLessonDate(event, afterDate) {
    for (let index = 1; index <= 370; index += 1) {
      const key = toDateKey(addDays(fromDateKey(afterDate), index));
      if (window.TochkaSchedule.occurs(event, key)) return key;
    }
    return "";
  }

  async function changeLessonStatus(id, occurrenceDate, status) {
    const events = readScheduleEvents(), index = events.findIndex(event => event.id === id);
    if (index < 0) return;
    events[index] = { ...events[index], statusByDate: { ...(events[index].statusByDate || {}), [occurrenceDate]: status }, updatedAt: new Date().toISOString() };
    await writeScheduleEvents(events);
    renderSchedule(); renderToday(); window.TochkaTeacherStatistics?.render();
  }

  async function moveScheduleOccurrence(id, sourceDate, targetDate, targetTime, duration) {
    const events = readScheduleEvents(), index = events.findIndex(event => event.id === id), original = events[index];
    if (!original) return false;
    const targetInstant = window.TochkaSchedule.instantFor(targetDate, targetTime, viewerTimeZone);
    if (!targetInstant) return false;
    const timezone = window.TochkaSchedule.timeZoneOf(original);
    const sourceSlot = window.TochkaSchedule.partsAt(targetInstant, timezone);
    const candidate = { ...original, date: sourceSlot.date, time: sourceSlot.time, duration: `${duration || durationToMinutes(original.duration)} мин`, timezone };
    candidate.startAt=targetInstant.toISOString(); candidate.endAt=new Date(targetInstant.getTime()+durationToMinutes(candidate.duration)*60000).toISOString();
    const conflicts = scheduleConflicts(candidate, id, sourceSlot.date);
    if (conflicts.length && !confirm(`На ${targetTime} уже есть занятие «${conflicts[0].event.title || "Без названия"}». Всё равно перенести?`)) return false;
    if (!confirm(`Перенести занятие на ${targetDate}, ${targetTime}?`)) return false;
    if (window.TochkaSchedule.recurrence(original)) {
      events[index] = { ...original, exceptions: { ...(original.exceptions || {}), [sourceDate]: { status: "moved", date: sourceSlot.date, time: sourceSlot.time, duration: candidate.duration, movedFrom: { date: sourceDate, time: original.time } } }, updatedAt: new Date().toISOString() };
    } else {
      events[index] = { ...original, date: sourceSlot.date, time: sourceSlot.time, duration: candidate.duration, startAt:candidate.startAt, endAt:candidate.endAt, timezone:candidate.timezone, movedFrom: original.movedFrom || { date: original.date, time: original.time }, status: "rescheduled", updatedAt: new Date().toISOString() };
    }
    await writeScheduleEvents(events); selectedDate = targetDate; renderSchedule(); renderToday(); return true;
  }

  function openWorkingHours() {
    const values=readWorkingHours(), names={1:"Понедельник",2:"Вторник",3:"Среда",4:"Четверг",5:"Пятница",6:"Суббота",7:"Воскресенье"};
    const dialog=document.createElement("dialog"); dialog.className="homework-solution-dialog working-hours-dialog";
    dialog.innerHTML=`<header><h2>Рабочие часы</h2><button type="button" data-working-close aria-label="Закрыть">×</button></header><form><p class="teacher-muted">Нерабочее время будет затемнено. Время окончания 01:00 относится к следующему дню.</p><div class="working-hours-list">${Object.keys(names).map(day=>`<label><input type="checkbox" name="enabled-${day}" ${values[day] ? "checked" : ""}><b>${names[day]}</b><input type="time" name="from-${day}" value="${values[day]?.[0]||"10:00"}"><span>—</span><input type="time" name="to-${day}" value="${values[day]?.[1]||"01:00"}"></label>`).join("")}</div><footer><button class="student-secondary" type="button" data-working-close>Отмена</button><button class="student-primary" type="submit">Сохранить</button></footer></form>`;
    document.body.append(dialog); const close=()=>{dialog.close();dialog.remove();}; dialog.querySelectorAll("[data-working-close]").forEach(button=>button.addEventListener("click",close));
    dialog.querySelector("form").addEventListener("submit",async event=>{event.preventDefault();const form=new FormData(event.currentTarget),next={};for(let day=1;day<=7;day+=1)next[day]=form.get(`enabled-${day}`)?[form.get(`from-${day}`),form.get(`to-${day}`)]:null;await writeWorkingHours(next);close();renderSchedule();}); dialog.showModal();
  }

  async function copyScheduleWeek() {
    const sourceStart=startOfWeek(fromDateKey(selectedDate)), targetStart=addDays(sourceStart,7), events=readScheduleEvents(), copies=[]; let skipped=0;
    for(let index=0;index<7;index+=1){const sourceDate=toDateKey(addDays(sourceStart,index)),targetDate=toDateKey(addDays(targetStart,index));for(const source of events){if(window.TochkaSchedule.recurrence(source)||!window.TochkaSchedule.occurs(source,sourceDate))continue;const copy={...source,id:`lesson-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,date:targetDate,status:"planned",movedFrom:null,attendance:{},statusByDate:{},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};if(scheduleConflicts(copy,"",targetDate).length){skipped+=1;continue;}copies.push(copy);}}
    if(!copies.length){window.TochkaTeacherWorkspace?.notify(skipped?"На следующей неделе все места уже заняты":"В этой неделе нет разовых занятий для копирования");return;}
    if(!confirm(`Скопировать ${copies.length} занятий на следующую неделю${skipped?`? ${skipped} конфликтов будет пропущено.`:"?"}`))return;
    await writeScheduleEvents([...events,...copies]);selectedDate=toDateKey(targetStart);renderSchedule();window.TochkaTeacherWorkspace?.notify(`Скопировано занятий: ${copies.length}`);
  }

  async function deleteScheduleEvent(id, occurrenceDate = "") {
    if (!isTeacher) return;
    const lesson = readScheduleEvents().find(event => event.id === id);
    if (!lesson) return;
    const events = readScheduleEvents(), index = events.findIndex(event => event.id === id);
    const recurring = Boolean(window.TochkaSchedule.recurrence(lesson));
    const scope = recurring ? seriesScope("Удалить занятие") : "all";
    if (!recurring && !confirm("Удалить занятие?")) return;
    if (scope === "all") events.splice(index, 1);
    else if (scope === "following") events[index] = { ...lesson, recurrence: { ...window.TochkaSchedule.recurrence(lesson), until: previousDate(occurrenceDate) }, repeatUntil: previousDate(occurrenceDate), updatedAt: new Date().toISOString() };
    else events[index] = { ...lesson, exceptions: { ...(lesson.exceptions || {}), [occurrenceDate]: { status: "cancelled" } }, updatedAt: new Date().toISOString() };
    try { await writeScheduleEvents(events); }
    catch (error) { window.TochkaTeacherWorkspace?.notify(error.message); return; }
    renderSchedule();
    renderToday();
    window.TochkaStudentProfile?.tick(true);
  }

  function attendanceLabel(value) {
    return ({ attended: "Проведено", missed: "Пропуск", cancelled: "Отменено", rescheduled: "Перенесено" })[value] || "Не отмечено";
  }

  async function saveAttendance(id, occurrenceDate, status, studentId = "") {
    if (!isTeacher) return;
    const events = readScheduleEvents();
    const index = events.findIndex(item => item.id === id);
    if (index < 0) return;
    const attendance = { ...(events[index].attendance || {}) };
    if (studentId) {
      const row = typeof attendance[occurrenceDate] === "object" ? { ...attendance[occurrenceDate] } : {};
      if (status) row[studentId] = status; else delete row[studentId];
      attendance[occurrenceDate] = row;
    } else if (status) attendance[occurrenceDate] = status;
    else delete attendance[occurrenceDate];
    events[index] = { ...events[index], attendance, updatedAt: new Date().toISOString() };
    await writeScheduleEvents(events);
    renderSchedule();
    window.TochkaTeacherStatistics?.render();
  }

  function openLesson(id, occurrenceDate = "") {
    const source = visibleScheduleEvents().find(item => item.id === id);
    if (!source) return;
    const lessonDate = occurrenceDate || source.date;
    const event = window.TochkaSchedule.occurrence(source, lessonDate) || source;
    const viewed = window.TochkaSchedule.viewerOccurrence(event, viewerTimeZone) || { ...event, displayDate: lessonDate, displayTime: event.time };
    const attendance = source.attendance?.[lessonDate] || {};
    const participantIds = scheduleParticipantIds(event);
    const participantRows = participantIds.map(id => ({ student: studentById(id), status: typeof attendance === "object" ? attendance[id] || "" : attendance })).filter(row => row.student);
    const dialog = document.createElement("dialog");
    dialog.className = "homework-solution-dialog lesson-details-dialog";
    const call = window.TochkaSchedule.safeUrl(event.link), resource = window.TochkaSchedule.safeUrl(event.resourceLink);
    dialog.innerHTML = `<header><h2>${escapeHtml(event.title || "Занятие")}</h2><button type="button" aria-label="Закрыть" data-close-lesson-details>×</button></header>
      <p>${escapeHtml(fromDateKey(viewed.displayDate).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" }))} · ${escapeHtml(viewed.displayTime)}–${minutesToTime(timeToMinutes(viewed.displayTime) + durationToMinutes(event.duration))}${event.repeatType === "regular" ? " · регулярно" : ""}</p>
      <p class="lesson-timezone">${escapeHtml(window.TochkaSchedule.timeZoneLabel(viewerTimeZone, viewed.startAt))}</p>
      <p><b>${escapeHtml(scheduleParticipantLabel(event))}</b> · ${escapeHtml((event.examType || "oge").toUpperCase())}</p>
      ${event.publicNote ? `<p class="lesson-note">${escapeHtml(event.publicNote)}</p>` : ""}
      ${isTeacher ? `<section class="lesson-attendance"><h3>Посещаемость · ${escapeHtml(fromDateKey(viewed.displayDate).toLocaleDateString("ru-RU", { day: "numeric", month: "long" }))}</h3><div class="attendance-roster">${participantRows.map(row => `<article><b>${escapeHtml(row.student.name)}</b><div>${[["attended","Присутствовал"],["missed","Отсутствовал"],["warned","Предупредил"],["rescheduled","Перенос"]].map(([value,label]) => `<button type="button" class="student-secondary ${row.status === value ? "is-active" : ""}" data-attendance-status="${value}" data-attendance-student="${escapeHtml(row.student.id)}">${label}</button>`).join("")}</div></article>`).join("")}</div></section>` : ""}
      ${isTeacher && event.privateNote ? `<section><h3>Только для преподавателя</h3><p class="lesson-note">${escapeHtml(event.privateNote)}</p></section>` : ""}
      ${call ? `<p><a class="student-primary" href="${escapeHtml(call)}" target="_blank" rel="noopener noreferrer">Перейти к занятию</a></p>` : ""}
      ${resource ? `<p><a href="${escapeHtml(resource)}" target="_blank" rel="noopener noreferrer">${escapeHtml(event.resourceTitle || "Материалы занятия")}</a></p>` : ""}
      <div class="homework-solution-files">${(event.files || []).map(file => `<button class="student-secondary" data-lesson-file="${escapeHtml(file.id)}"><i data-lucide="file-text"></i><span>${escapeHtml(file.name)}</span></button>`).join("")}</div>
      ${isTeacher ? `<footer class="lesson-actions"><button class="student-primary" data-lesson-homework>Назначить ДЗ</button><button class="student-secondary" data-edit-lesson>Редактировать</button><button class="student-secondary" data-duplicate-lesson>Дублировать</button><button class="student-secondary" data-cancel-lesson>Отменить</button><button class="teacher-link" data-delete-lesson>Удалить</button></footer>` : ""}`;
    document.body.append(dialog);
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.querySelector("[data-close-lesson-details]").addEventListener("click", close);
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
    dialog.querySelectorAll("[data-lesson-file]").forEach(button => button.addEventListener("click", () => window.TochkaHomeworkSubmission.view(button.dataset.lessonFile, "Материалы занятия")));
    dialog.querySelectorAll("[data-attendance-status]").forEach(button => button.addEventListener("click", async () => { await saveAttendance(id, lessonDate, button.dataset.attendanceStatus, button.dataset.attendanceStudent); close(); openLesson(id, lessonDate); }));
    dialog.querySelector("[data-edit-lesson]")?.addEventListener("click", () => { close(); scheduleEditing = { id, date: lessonDate }; scheduleModalOpen = true; renderSchedule(); });
    dialog.querySelector("[data-duplicate-lesson]")?.addEventListener("click", () => { close(); activeScheduleSlot = { date: viewed.displayDate, time: viewed.displayTime, duration: durationToMinutes(event.duration) }; scheduleEditing = null; scheduleModalOpen = true; renderSchedule(); });
    dialog.querySelector("[data-lesson-homework]")?.addEventListener("click", () => { close(); openHomeworkStartModal(event.groupId ? { groupId: event.groupId } : { studentId: event.studentId }); });
    dialog.querySelector("[data-cancel-lesson]")?.addEventListener("click", async () => { close(); await changeLessonStatus(id, lessonDate, "cancelled"); });
    dialog.querySelector("[data-delete-lesson]")?.addEventListener("click", async () => { close(); await deleteScheduleEvent(id, lessonDate); });
    window.lucide?.createIcons();
    dialog.showModal();
  }

  function teacherHomeworkMatches(assignment, filter) {
    if (filter === "archived") return assignment.status === "archived";
    if (assignment.status === "archived" && !["submitted", "waiting", "checked"].includes(filter)) return false;
    const submissions = assignmentStudentSubmissions(assignment);
    if (filter === "submitted") return submissions.some(item => item.ready);
    if (filter === "waiting") return submissions.some(item => item.ready && !item.review);
    if (filter === "checked") return submissions.some(item => item.review);
    if (filter === "active") return submissions.some(item => !item.ready && !item.review);
    if (filter === "overdue") return teacherHomeworkMatches(assignment, "active") && homeworkDeadlineState(assignment.dueDate).className === "is-overdue";
    return true;
  }

  function teacherHomeworkFilterCount(filter) {
    const submissions = teacherHomeworkSubmissions();
    if (filter === "submitted") return submissions.length;
    if (filter === "waiting") return submissions.filter(item => !item.review).length;
    if (filter === "checked") return submissions.filter(item => item.review).length;
    return homeworkAssignmentsForUser().filter(item => teacherHomeworkMatches(item, filter)).length;
  }

  function renderHomework() {
    const list = $("#studentHomeworkList");
    if (!list) return;
    const assignments = sortedHomeworkAssignments();
    const teacherSubmissions = isTeacher ? teacherHomeworkSubmissions() : [];
    const teacherQueue = teacherSubmissions.filter(item => !item.review);
    const teacherReviewed = teacherSubmissions.filter(item => item.review);
    const submissionFilter = ["submitted", "waiting", "checked"].includes(teacherHomeworkFilter);
    const visibleAssignments = isTeacher ? (submissionFilter ? [] : homeworkAssignmentsForUser().filter(assignment => teacherHomeworkMatches(assignment, teacherHomeworkFilter))) : assignments.filter(assignment => {
      const submission = assignmentSubmissionForStudent(assignment, user?.id);
      return homeworkFilter === "checked" ? Boolean(submission.review) : homeworkFilter === "waiting" ? submission.ready && !submission.review : !submission.ready;
    });
    const cards = visibleAssignments.map((assignment) => {
      const course = courseBySlug(assignment.courseSlug);
      const pdfHomework = isPdfHomework(assignment);
      const progress = assignmentProgress(assignment);
      const studentSubmission = !isTeacher ? assignmentSubmissionForStudent(assignment, user?.id) : null;
      const seasonBlocked = !isTeacher && !studentSubmission?.ready && window.TochkaSeason?.blockedReason(assignment, user?.id);
      const review = studentSubmission?.review || null;
      const complete = !isTeacher && progress.total > 0 && progress.completed >= progress.total;
      const submitted = !isTeacher && Boolean(studentSubmission?.ready) && !review;
      const deadline = review
        ? { className: "is-complete", label: "Проверено" }
        : submitted
          ? { className: "is-submitted", label: "Ждёт проверки" }
          : homeworkDeadlineState(assignment.dueDate);
      const groupNames = (assignment.groupIds || [])
        .map((id) => groups.find((group) => group.id === id)?.name)
        .filter(Boolean);
      const directNames = (assignment.studentIds || []).map((id) => studentById(id)?.name).filter(Boolean);
      const submissions = isTeacher ? assignmentStudentSubmissions(assignment) : [];
      const waiting = submissions.filter((item) => item.ready && !item.review).length;
      const checked = submissions.filter((item) => item.review).length;
      const progressText = isTeacher
        ? (submissions.length ? `Получатели: ${submissions.length} · На проверке: ${waiting} · Проверено: ${checked}` : "В группе нет учеников. Добавьте их в разделе «Ученики».")
        : review
          ? `${review.automatic ? "Автоматическая проверка" : "Проверено преподавателем"} · ${homeworkScoreText(review)}`
          : submitted
            ? "Ответ отправлен · ждёт проверки преподавателя"
            : pdfHomework
              ? "Откройте PDF и сдайте работу после выполнения"
              : `${progress.completed} из ${progress.total} выполнено · ${progress.correct} верно`;
      const shownPercent = submitted ? 100 : progress.percent;
      const cardStateClass = review || complete ? "is-complete" : (submitted ? "is-submitted" : "");
      return `
        <article class="student-homework-assignment ${cardStateClass}">
          <div class="student-homework-assignment-main">
            <div class="student-homework-assignment-meta">
              <span class="student-homework-deadline ${deadline.className}">${escapeHtml(deadline.label)}</span>
              <small>${escapeHtml(homeworkSourceLabel(assignment))}</small>
            </div>
            <h3>${escapeHtml(assignment.title || "Домашняя работа")}</h3>
            ${window.TochkaSeasonUI?.assignmentLabel(assignment) || ""}
            ${seasonBlocked ? `<p class="season-muted">${escapeHtml(seasonBlocked)}</p>` : ""}
            ${assignment.note ? `<p>${escapeHtml(assignment.note)}</p>` : ""}
            ${pdfHomework ? `<div class="homework-pdf-file"><span>PDF</span><div><b>${escapeHtml(assignment.pdf?.name || "homework.pdf")}</b><small>${escapeHtml(homeworkPdfSize(assignment))}</small></div></div>` : ""}
            ${isTeacher && (groupNames.length || directNames.length) ? `<div class="student-homework-groups">${[...groupNames, ...directNames].map((name) => `<span>${escapeHtml(name)}</span>`).join("")}</div>` : ""}
            <div class="student-homework-progress-copy"><span>${escapeHtml(progressText)}</span><b>${shownPercent}%</b></div>
            <div class="student-homework-progress" aria-label="Выполнено ${shownPercent}%"><i style="width:${shownPercent}%"></i></div>
            ${review ? `<div class="student-homework-grade"><b>${review.points}/${review.maxPoints} баллов</b><span>${escapeHtml(review.comment || "Работа проверена. Комментарий преподавателя не добавлен.")}</span></div>` : ""}
            ${pdfHomework && !isTeacher ? window.TochkaHomeworkSubmission?.renderFiles(assignment, user.id) || "" : ""}
          </div>
          <div class="student-homework-assignment-actions">
            ${isTeacher
              ? `<button class="student-primary" type="button" data-review-homework="${escapeHtml(assignment.id)}">${waiting ? `Проверить · ${waiting}` : "Результаты"}</button><button class="student-secondary" type="button" ${pdfHomework ? `data-open-homework-pdf="${escapeHtml(assignment.id)}"` : `data-open-homework="${escapeHtml(assignment.id)}"`}>${pdfHomework ? "Открыть PDF" : "Задания"}</button>${pdfHomework && assignment.answerPdf?.id ? `<button class="student-secondary" type="button" data-open-homework-answer="${escapeHtml(assignment.id)}">Ответы</button>` : ""}`
              : pdfHomework
                ? `<button class="student-primary" type="button" data-open-homework-pdf="${escapeHtml(assignment.id)}">Открыть PDF</button>${!review && !submitted ? `<button class="student-secondary" type="button" data-submit-homework-pdf="${escapeHtml(assignment.id)}">Сдать</button>` : ""}`
                : `<button class="student-primary" type="button" data-open-homework="${escapeHtml(assignment.id)}" ${seasonBlocked ? "disabled" : ""}>${review || submitted ? "Посмотреть" : (complete ? "Проверить статус" : "Решать")}</button>`}
            ${isTeacher && assignment.status !== "archived" ? `<button class="homework-delete-button" type="button" data-delete-homework="${escapeHtml(assignment.id)}" aria-label="Убрать домашнюю работу из активных" title="Убрать из активных">×</button>` : ""}
          </div>
        </article>`;
    }).join("");

    const emptyContent = cards || `
      <div class="student-empty-state student-homework-empty">
        <b>${isTeacher ? (assignments.length ? "Работ с таким статусом нет" : "Домашних заданий пока нет") : homeworkFilter === "checked" ? "Проверенных работ пока нет" : homeworkFilter === "waiting" ? "На проверке ничего нет" : "Домашки к выполнению нет"}</b>
        <span>${isTeacher ? "Выдайте задачи из курса или прикрепите готовый PDF-файл." : "Новое ДЗ появится здесь сразу после назначения преподавателем."}</span>
        ${isTeacher ? `<div class="homework-empty-actions"><button class="student-secondary" type="button" data-start-homework-pdf>PDF-файлом</button><button class="student-primary" type="button" data-start-homework>Из курса</button></div>` : ""}
      </div>`;
    const teacherStatusContent = teacherHomeworkFilter === "submitted"
      ? renderTeacherHomeworkSubmissions(teacherSubmissions)
      : teacherHomeworkFilter === "waiting"
        ? renderTeacherHomeworkQueue(teacherQueue)
        : teacherHomeworkFilter === "checked"
          ? renderTeacherHomeworkSubmissions(teacherReviewed)
          : "";
    const teacherQueueContent = isTeacher && teacherHomeworkFilter === "all" ? renderTeacherHomeworkQueue(teacherQueue) : "";
    const teacherAssignmentContent = isTeacher && submissionFilter
      ? (teacherStatusContent || emptyContent)
      : `${teacherQueueContent}${isTeacher && teacherHomeworkFilter === "all" && cards ? '<h3 class="teacher-homework-assignment-heading">Назначенные домашние работы</h3>' : ""}${emptyContent}`;
    list.innerHTML = (isTeacher ? `<nav class="homework-filter-tabs" aria-label="Статус домашних заданий">${[["all", "Все"], ["submitted", "Сданные"], ["waiting", "На проверке"], ["active", "В работе"], ["checked", "Проверено"], ["overdue", "Просрочены"], ["archived", "Архив"]].map(([key, label]) => `<button type="button" data-teacher-homework-filter="${key}" aria-pressed="${teacherHomeworkFilter === key}" class="${teacherHomeworkFilter === key ? "is-active" : ""}">${label} · ${teacherHomeworkFilterCount(key)}</button>`).join("")}</nav>` : `<nav class="homework-filter-tabs" aria-label="Статус домашки">${[["active", "Выполнить"], ["waiting", "На проверке"], ["checked", "Проверено"]].map(([key, label]) => `<button type="button" data-homework-filter="${key}" aria-pressed="${homeworkFilter === key ? "true" : "false"}" class="${homeworkFilter === key ? "is-active" : ""}">${label}</button>`).join("")}</nav>`) + (isTeacher ? teacherAssignmentContent : emptyContent);
    const active = assignments.filter((assignment) => {
      if (isTeacher) return true;
      const submission = assignmentSubmissionForStudent(assignment, user?.id);
      return !submission.review && !submission.ready;
    }).length;
    const waitingTotal = isTeacher ? teacherQueue.length : 0;
    $("#homeworkSummary").textContent = isTeacher ? `${waitingTotal} сдано · ${assignments.length} активно` : `${active} к выполнению`;

    const workflow = $("#teacherHomeworkWorkflow");
    if (workflow) {
      workflow.hidden = !isTeacher;
      workflow.innerHTML = isTeacher ? `
        <div class="teacher-homework-workflow-copy"><b>Выдать домашнее задание</b></div>
        <div class="teacher-homework-workflow-actions"><button class="student-secondary" type="button" data-start-homework-pdf>PDF-файлом</button><button class="student-primary" type="button" data-start-homework>+ Из курса</button></div>` : "";
    }

    const note = $("#homeworkAside");
    if (note) {
      const kicker = note.querySelector("span");
      const title = note.querySelector("h2");
      const copy = note.querySelector("p");
      const button = note.querySelector("button");
      if (isTeacher) {
        if (kicker) kicker.textContent = "Проверка работ";
        if (title) title.textContent = waitingTotal ? `${waitingTotal} работ ждут вашей оценки.` : "Все сданные работы проверены.";
        if (copy) copy.textContent = "Откройте ДЗ, выберите ученика, посмотрите ответы и фото решения, затем поставьте баллы и оставьте комментарий.";
        if (button) {
          button.textContent = waitingTotal ? "Открыть очередь" : "Создать новое ДЗ";
          button.removeAttribute("data-student-tab");
          button.removeAttribute("data-review-homework");
          button.removeAttribute("data-start-homework");
          if (waitingTotal && assignments[0]) button.dataset.reviewHomework = assignments.find((assignment) => assignmentStudentSubmissions(assignment).some((item) => item.ready && !item.review))?.id || assignments[0].id;
          else button.dataset.startHomework = "";
        }
      }
    }
  }

  function taskNumberStats() {
    const stats = new Map();
    Object.values(tasksByCourse).flat().forEach((task) => {
      if (!task || typeof task !== "object") return;
      const number = task.ogeNumber || task.number || task.examNumber || task.oge_number;
      if (!number) return;
      const key = String(number).replace(/[^\d]/g, "");
      if (!key) return;
      stats.set(key, (stats.get(key) || 0) + 1);
    });
    return Array.from(stats.entries())
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([number, count]) => ({ number, count }));
  }

  function renderTasksPanel() {
    const board = $("#studentTaskBoard");
    if (!board) return;
    $("#tasksSummary").textContent = `${programCourses().length} курсов`;
    const stats = taskNumberStats();
    const numberButtons = stats.length ? stats.map((item) => `
      <button class="student-number-chip" type="button" data-task-number="${escapeHtml(item.number)}">
        <b>№${escapeHtml(item.number)}</b>
        <span>${item.count.toLocaleString("ru-RU")}</span>
      </button>`).join("") : `<div class="student-empty-state"><b>Банк ещё загружается</b><span>Когда задания доступны в данных, они появляются здесь по номерам ОГЭ.</span></div>`;

    const courseRows = programCourses().map((course) => {
      const total = courseTasks(course).length || course.tests || 0;
      const progress = courseProgress(course);
      return `
        <article class="student-task-course" data-course-search="${escapeHtml((normalizeCourseTitle(course) + " " + [...new Set(courseTasks(course).map(task => taskTopic(task)))].join(" ")).toLowerCase())}">
          <span class="student-course-icon">${escapeHtml(course.symbol || "•")}</span>
          <div>
            <b>${escapeHtml(normalizeCourseTitle(course))}</b>
            <small>${total.toLocaleString("ru-RU")} заданий · ${progress}% пройдено</small>
          </div>
          <a href="courses/${course.slug}/index.html">Открыть</a>
        </article>`;
    }).join("");

    board.innerHTML = `
      <div class="student-task-course-list">${courseRows || '<div class="student-empty-state"><b>Курсов пока нет</b><span>Преподаватель ещё не открыл доступ.</span></div>'}</div>
      <p id="courseSearchEmpty" hidden>Курс или тема не найдены.</p>
      <a class="student-secondary course-diagnostic-link" href="diagnostic.html">Быстрая диагностика</a>`;
  }

  function renderParentPanel() {
    const node = $("#studentParentPanel");
    if (!node) return;
    if (isTeacher) {
      $("#parentSummary").textContent = `${parents.length} родителей`;
      node.innerHTML = parents.length ? parents.map((parent) => {
        const linked = students.filter((student) => (parent.studentIds || []).includes(student.id)).map((student) => student.name).join(", ") || "дети не привязаны";
        return `<article class="student-info-row"><b>${escapeHtml(parent.name)}</b><span>${escapeHtml(parent.login)} · ${escapeHtml(linked)}</span></article>`;
      }).join("") : `<div class="student-empty-state"><b>Родителей пока нет</b><span>Создай родительский аккаунт в полном кабинете учителя, и он появится здесь.</span></div>`;
      return;
    }

    if (isParent) {
      const children = typeof auth?.childrenForParent === "function" ? auth.childrenForParent(user.id) : [];
      $("#parentSummary").textContent = `${children.length} детей`;
      node.innerHTML = children.length ? children.map((child) => `<article class="student-info-row"><b>${escapeHtml(child.name)}</b><span>${escapeHtml(child.className || "без класса")} · результаты доступны родителю</span></article>`).join("") : `<div class="student-empty-state"><b>Дети не привязаны</b><span>Попроси преподавателя привязать ученика к родительскому аккаунту.</span></div>`;
      return;
    }

    const linkedParents = typeof auth?.parentsForStudent === "function" ? auth.parentsForStudent(user?.id) : [];
    $("#parentSummary").textContent = `${linkedParents.length} родителей`;
    node.innerHTML = linkedParents.length ? linkedParents.map((parent) => `<article class="student-info-row"><b>${escapeHtml(parent.name)}</b><span>${escapeHtml(parent.login)} · видит твой прогресс</span></article>`).join("") : `<div class="student-empty-state"><b>Родители не привязаны</b><span>Когда преподаватель добавит родителя, он сможет видеть результаты здесь.</span></div>`;
  }

  function renderTeacherPanel() {
    if (isTeacher && window.TochkaTeacherWorkspace) {
      window.TochkaTeacherWorkspace.render();
      return;
    }
    const node = $("#studentTeacherPanel");
    if (!node) return;
    const assignments = sortedHomeworkAssignments();
    const queue = teacherHomeworkQueue(assignments);
    $("#teacherSummary").textContent = `${queue.length} работ на проверке`;
    node.innerHTML = `
      <article class="student-info-row"><b>Домашние задания</b><span>${assignments.length} активных назначений · ${queue.length} работ ждут оценки</span><button type="button" data-student-tab="homework">Выдать и проверить</button></article>
      <article class="student-info-row"><b>Ученики</b><span>${students.length} аккаунтов · ${groups.length} групп</span><a href="admin.html">Полный кабинет</a></article>
      <article class="student-info-row"><b>Расписание</b><span>Занятия добавляются во вкладке «Расписание» через + на дате.</span><button type="button" data-student-tab="schedule">Открыть расписание</button></article>
      <article class="student-info-row"><b>Отчёты</b><span>Общий прогресс, ошибки и результаты диагностики по каждому ученику.</span><a href="admin.html#students">Открыть отчёты</a></article>`;
  }

  function renderPanels() {
    today.setTime(Date.now());
    renderGreeting();
    renderHomeDashboard();
    renderCourses();
    renderToday();
    renderSchedule();
    renderHomework();
    renderTasksPanel();
    renderParentPanel();
    renderTeacherPanel();
    window.TochkaTeacherStatistics?.render();
  }

  function switchTab(tab) {
    if (tab === "profile") {
      if (user?.role !== "student") return;
      window.TochkaStudentProfile?.render();
    }
    if (tab === "season") window.TochkaSeasonUI?.render();
    if (tab === "multiplication") {
      if (!["student", "teacher"].includes(user?.role)) return;
      window.TochkaMultiplication?.render();
    }
    if (tab === "progress") {
      if (user?.role !== "student") return;
      window.TochkaProgressUI?.render();
    }
    if (tab === "statistics") {
      if (!isTeacher) return;
      window.TochkaTeacherStatistics?.render();
    }
    const navTab = tab === "course" ? (activeHomeworkAssignmentId ? "homework" : "tasks") : tab;
    $$("[data-student-tab]").forEach((node) => {
      node.classList.toggle("is-active", node.dataset.studentTab === navTab);
      if (node.closest(".student-menu")) node.setAttribute("aria-current", node.dataset.studentTab === navTab ? "page" : "false");
    });
    $$("[data-student-panel]").forEach((node) => node.classList.toggle("is-active", node.dataset.studentPanel === tab));
    saveAppState({ tab, courseSlug: activeCourseSlug, courseReturnTab, selectedDate });
    updateRoute(tab);
    if (tab !== "course") window.scrollTo({ top: 0, behavior: "instant" });
  }

  function updateRoute(tab) {
    const route = new URL(location.href);
    route.search = "";
    if (tab === "course") {
      route.searchParams.set("course", activeCourseSlug);
      if (activeHomeworkAssignmentId) {
        route.searchParams.set("homework", activeHomeworkAssignmentId);
        route.searchParams.set("step", String(homeworkTaskIndex));
      } else if (linkedTaskId) route.searchParams.set("task", linkedTaskId);
    } else route.searchParams.set("tab", tab);
    history.replaceState(null, "", route);
  }

  function restoreLastView() {
    const route = new URLSearchParams(location.search);
    const allowedTabs = new Set(isTeacher
      ? ["home", "teacher", "homework", "schedule", "parents", "tasks", "statistics", "season", "multiplication"]
      : ["home", "homework", "schedule", "tasks", "diagnostic", "season", "multiplication", "progress", "profile"]);
    if (allowedTabs.has(route.get("tab"))) {
      switchTab(route.get("tab"));
      return;
    }
    if (route.get("course") && openCourseInCabinet(route.get("course"), {
      taskId: route.get("task"), assignmentId: route.get("homework") || "",
      homeworkTaskIndex: route.has("step") ? Number(route.get("step")) : undefined,
      returnTab: route.has("homework") ? "homework" : "tasks"
    })) return;
    const state = readAppState();
    if (state.selectedDate) selectedDate = state.selectedDate;
    if (state.courseReturnTab) courseReturnTab = state.courseReturnTab;
    if (state.homeworkAssignmentId) activeHomeworkAssignmentId = state.homeworkAssignmentId;
    if (state.selectedDate) renderSchedule();

    if (state.tab === "course" && state.courseSlug && courseBySlug(state.courseSlug)) {
      if (openCourseInCabinet(state.courseSlug, { returnTab: state.courseReturnTab || "home", assignmentId: state.homeworkAssignmentId || "", homeworkTaskIndex: state.homeworkTaskIndex })) return;
    }

    if (allowedTabs.has(state.tab)) {
      switchTab(state.tab);
    } else {
      switchTab("home");
    }
  }

  function activeCourseTasks() {
    const course = courseBySlug(activeCourseSlug);
    return course ? courseTasks(course) : [];
  }

  function taskById(id) {
    return activeCourseTasks().find((task) => String(task?.id) === String(id)) || null;
  }

  function rowAnswerInput(row) {
    return row?.querySelector("input[data-course-task-answer]") || null;
  }

  function insertIntoInput(input, text, cursorBack = 0) {
    if (!input) return;
    const value = String(text || "");
    const start = Number.isFinite(input.selectionStart) ? input.selectionStart : input.value.length;
    const end = Number.isFinite(input.selectionEnd) ? input.selectionEnd : start;
    input.setRangeText(value, start, end, "end");
    const position = Math.max(0, input.selectionEnd - Number(cursorBack || 0));
    input.setSelectionRange(position, position);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function imageFileToDataUrl(file) {
    return new Promise((resolve) => {
      if (!file || !String(file.type || "").startsWith("image/")) {
        resolve("");
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => resolve("");
      reader.onload = () => {
        const raw = String(reader.result || "");
        const image = new Image();
        image.onerror = () => resolve(raw);
        image.onload = () => {
          try {
            const maxSide = 1280;
            const scale = Math.min(1, maxSide / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
            const width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
            const height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            context.drawImage(image, 0, 0, width, height);
            resolve(canvas.toDataURL("image/jpeg", 0.78));
          } catch (_) {
            resolve(raw);
          }
        };
        image.src = raw;
      };
      reader.readAsDataURL(file);
    });
  }

  function updateSolutionPreview(input, attachment) {
    const box = input.closest(".solution-upload");
    if (!box) return;
    box.classList.toggle("has-file", Boolean(attachment));
    const label = box.querySelector("label span");
    const name = box.querySelector("[data-solution-name]");
    const preview = box.querySelector("[data-solution-preview]");
    if (label) label.textContent = attachment ? "Фото приложено ✓" : "Приложить фото решения";
    if (name) name.textContent = attachment ? attachment.file.name : "Для №20–25 фото решения обязательно";
    if (preview) {
      if (attachment?.url) {
        preview.src = attachment.url;
        preview.hidden = false;
      } else {
        preview.removeAttribute("src");
        preview.hidden = true;
      }
    }
  }

  async function handleCourseSolutionFile(input) {
    const file = input.files && input.files[0];
    const taskId = input.dataset.dashboardSolutionFile;
    const previous = courseSolutionFiles.get(taskId);
    if (previous?.url) URL.revokeObjectURL(previous.url);
    if (!file) {
      courseSolutionFiles.delete(taskId);
      updateSolutionPreview(input, null);
      return;
    }
    const attachment = {
      file,
      url: URL.createObjectURL(file),
      dataUrl: "",
      pending: null
    };
    attachment.pending = imageFileToDataUrl(file).then((dataUrl) => {
      attachment.dataUrl = dataUrl;
      return dataUrl;
    });
    courseSolutionFiles.set(taskId, attachment);
    updateSolutionPreview(input, attachment);
    await attachment.pending.catch(() => "");
  }

  async function ensureAttachmentReady(attachment) {
    if (!attachment) return null;
    if (attachment.pending && !attachment.dataUrl) {
      await attachment.pending.catch(() => "");
    }
    return attachment;
  }

  async function handleCourseTaskCheck(button) {
    const taskId = button.dataset.courseCheckTask;
    const task = taskById(taskId);
    const row = button.closest(".student-course-answer-row");
    const input = rowAnswerInput(row);
    const message = row?.querySelector(".answer-status");
    if (!task || !row || !input || !message) return;

    const priorState = courseTaskAttemptState(task);
    if (!isTeacher && priorState.locked) {
      input.disabled = true;
      button.disabled = true;
      message.textContent = courseAttemptStatusText(priorState);
      return;
    }

    row.classList.remove("is-correct", "is-retry", "is-wrong", "is-empty", "is-manual");
    const rawValue = input.value.trim();
    const hasKnownAnswer = Boolean(String(task.answer ?? "").trim());
    let attachment = courseSolutionFiles.get(task.id);

    if (isSecondPartTask(task) && !attachment) {
      row.classList.add("is-empty");
      message.textContent = "Приложи фото решения — без него №20–25 не проверяются";
      if (rawValue) await recordCourseAttempt(task, rawValue, "photo_missing", false, null);
      return;
    }

    if (attachment?.pending && !attachment.dataUrl) {
      message.textContent = "Сохраняю фото решения...";
      attachment = await ensureAttachmentReady(attachment);
    }

    if (isSecondPartTask(task)) {
      const value = rawValue || "[фото решения]";
      await recordCourseAttempt(task, value, "manual", null, attachment);
      saveCourseResult(task, null);
      row.classList.add("is-manual");
      message.textContent = "Решение сохранено · проверит преподаватель";
      input.disabled = true;
      button.disabled = true;
      return;
    }

    if (!rawValue && hasKnownAnswer) {
      row.classList.add("is-empty");
      message.textContent = "Введи ответ к этой задаче";
      return;
    }

    if (!rawValue && !hasKnownAnswer && !attachment) {
      row.classList.add("is-empty");
      message.textContent = "Запиши ответ или приложи решение";
      return;
    }

    if (!hasKnownAnswer) {
      const value = rawValue || "[фото решения]";
      await recordCourseAttempt(task, value, "manual", null, attachment);
      saveCourseResult(task, null);
      row.classList.add("is-manual");
      message.textContent = "Попытка сохранена · нужна ручная проверка";
      input.disabled = true;
      button.disabled = true;
      return;
    }

    if (window.TochkaAnswers.check(rawValue, task)) {
      const used = Math.min(3, priorState.used + 1);
      await recordCourseAttempt(task, rawValue, "correct", true, attachment);
      saveCourseResult(task, true);
      row.classList.add(used > 1 ? "is-retry" : "is-correct");
      message.textContent = used > 1 ? `Верно со ${used}-й попытки` : "Верно с первой попытки";
      input.disabled = true;
      button.disabled = true;
      return;
    }

    const used = Math.min(3, priorState.used + 1);
    await recordCourseAttempt(task, rawValue, "wrong", false, attachment);
    saveCourseResult(task, false);
    row.classList.add("is-wrong");
    input.disabled = used >= 3;
    button.disabled = used >= 3;
    message.textContent = used >= 3
      ? "Неверно · использованы все 3 проверки. Повторение закрыто"
      : `Неверно · проверка ${used} из 3. Осталось ${3 - used}`;
  }

  function bindEvents() {
    document.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.matches?.("[data-course-task-answer]")) {
        event.preventDefault();
        event.target.closest(".answer-row")?.querySelector("[data-course-check-task]")?.click();
        return;
      }
      if (event.key === "Escape" && $("#homeworkPdfPreview")) {
        closeHomeworkPdfPreview();
        return;
      }
      if (event.key === "Escape" && homeworkPdfModalOpen) {
        homeworkPdfModalOpen = false;
        renderHomeworkPdfModal();
        return;
      }
      if (event.key === "Escape" && homeworkReviewAssignmentId) {
        homeworkReviewAssignmentId = "";
        homeworkReviewStudentId = "";
        renderHomeworkReviewModal();
        return;
      }
      if (event.key === "Escape" && homeworkStartModalOpen) {
        homeworkStartModalOpen = false;
        renderHomeworkStartModal();
        return;
      }
      if (event.key === "Escape" && homeworkAssignModalOpen) {
        homeworkAssignModalOpen = false;
        renderHomeworkAssignModal();
        return;
      }
      const slot = event.target.closest?.("[data-calendar-slot]");
      if (!slot || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      activeScheduleSlot = { date: slot.dataset.slotDate, time: slot.dataset.slotTime, calendarDate: slot.dataset.slotCalendarDate, logicalMinutes: Number(slot.dataset.slotMinutes) };
      selectedDate = slot.dataset.slotCalendarDate || slot.dataset.slotDate || selectedDate;
      renderSchedule();
    });

    document.addEventListener("toggle", (event) => {
      const details = event.target;
      if (!(details instanceof HTMLDetailsElement) || !details.matches("[data-reveal-once]") || !details.open) return;
      const key = `tochka-reveal-${user?.id || "guest"}-${details.dataset.revealOnce}`;
      const summary = details.querySelector("summary");
      if (localStorage.getItem(key)) {
        details.open = false;
        if (summary) summary.textContent = summary.textContent.replace("доступно 1 открытие", "уже просмотрено");
        return;
      }
      const isSolution = String(details.dataset.revealOnce).includes(":solution");
      const ok = confirm(isSolution
        ? "Решение можно открыть только один раз. После закрытия повторно посмотреть его будет нельзя. Открыть решение сейчас?"
        : "Показать ответ? Сначала попробуйте решить задание самостоятельно.");
      if (!ok) {
        details.open = false;
        return;
      }
      localStorage.setItem(key, new Date().toISOString());
    }, true);

    $$("[data-student-tab]").forEach((node) => {
      node.addEventListener("click", () => switchTab(node.dataset.studentTab));
    });

    $("#studentSearch")?.addEventListener("input", (event) => {
      const query = event.currentTarget.value.trim().toLowerCase();
      switchTab("tasks");
      $$(".student-task-course").forEach((row) => {
        row.hidden = query && !row.dataset.courseSearch.includes(query);
      });
      $("#courseSearchEmpty").hidden = !query || $$(".student-task-course").some(row => !row.hidden);
    });
    document.addEventListener("input", event => {
      const input = event.target.closest("[data-course-task-answer]");
      if (!input) return;
      try { localStorage.setItem(taskDraftKey(input.dataset.courseTaskAnswer), input.value); }
      catch (_) { input.closest(".answer-row").querySelector(".answer-status").textContent = "Не удалось сохранить черновик: хранилище браузера заполнено."; }
    });

    setupAutoSidebar();

    document.addEventListener("click", async (event) => {
      const lesson = event.target.closest("[data-open-lesson]");
      if (lesson) { event.preventDefault(); openLesson(lesson.dataset.openLesson, lesson.dataset.lessonDate); return; }
      const statisticsTask = event.target.closest("[data-stats-open-task]");
      if (statisticsTask && isTeacher) {
        const course = courseBySlug(statisticsTask.dataset.statsCourse);
        const taskId = statisticsTask.dataset.statsOpenTask;
        if (course && courseTasks(course).some(task => String(task.id) === taskId)) {
          openCourseInCabinet(course.slug, { taskId, returnTab: "statistics" });
        } else window.TochkaTeacherWorkspace?.notify("Это задание больше не доступно в курсе. Запись попытки сохранена.");
        return;
      }
      const teacherFilter = event.target.closest("[data-teacher-homework-filter]");
      if (teacherFilter && isTeacher) {
        teacherHomeworkFilter = teacherFilter.dataset.teacherHomeworkFilter;
        renderHomework();
        return;
      }
      const filter = event.target.closest("[data-homework-filter]");
      if (filter) {
        homeworkFilter = filter.dataset.homeworkFilter;
        renderHomework();
        return;
      }
      const result = event.target.closest("[data-show-homework-result]");
      if (result) {
        if (result.dataset.showHomeworkResult && window.TochkaStudentProfile) {
          switchTab("profile");
          window.TochkaStudentProfile.openWork(result.dataset.showHomeworkResult);
          return;
        }
        homeworkFilter = "checked";
        renderHomework();
        switchTab("homework");
        return;
      }
      const homeworkIndex = event.target.closest("[data-homework-index]");
      const homeworkStep = event.target.closest("[data-homework-step]");
      if (homeworkIndex || homeworkStep) {
        const nextIndex = homeworkIndex ? Number(homeworkIndex.dataset.homeworkIndex) : homeworkTaskIndex + Number(homeworkStep.dataset.homeworkStep);
        activateHomeworkTaskIndex(nextIndex, { scroll: true, persist: true });
        return;
      }
      if (event.target.closest("[data-submit-course-homework]")) {
        try {
          await auth.submitHomeworkAssignment(activeHomeworkAssignmentId);
          renderHomeworkRunner();
          renderHomework();
          renderHomeDashboard();
          renderGreeting();
        } catch (error) { alert(error.message); }
        return;
      }
      const returnTeacherPreview = event.target.closest("[data-return-teacher-preview]");
      if (returnTeacherPreview) {
        event.preventDefault();
        const destination = auth.previewInfo()?.returnUrl || "index.html?tab=teacher";
        if (auth?.returnToTeacher?.()) location.href = destination;
        return;
      }
      if (event.target.closest("[data-reset-teacher-preview]")) {
        if (confirm("Начать тест с нуля? Тестовые ответы будут очищены. Настоящий прогресс ученика не изменится.") && auth.resetPreview()) location.href = "index.html?tab=home";
        return;
      }
      const tabButton = event.target.closest("[data-student-tab]");
      if (tabButton) {
        event.preventDefault();
        switchTab(tabButton.dataset.studentTab);
        return;
      }
      const homePriorityAction = event.target.closest("[data-home-priority-action]");
      if (homePriorityAction) {
        event.preventDefault();
        if (isTeacher) openHomeworkStartModal();
        else switchTab("homework");
        return;
      }
      const startHomeworkButton = event.target.closest("[data-start-homework]");
      if (startHomeworkButton) {
        event.preventDefault();
        openHomeworkStartModal();
        return;
      }
      const startHomeworkPdfButton = event.target.closest("[data-start-homework-pdf]");
      if (startHomeworkPdfButton) {
        event.preventDefault();
        if (!startHomeworkPdfButton.closest("#homeworkStartModal")) homeworkRecipients = {};
        openHomeworkPdfModal();
        return;
      }
      const startHomeworkCourseButton = event.target.closest("[data-start-homework-course]");
      if (startHomeworkCourseButton) {
        event.preventDefault();
        startHomeworkCourse(startHomeworkCourseButton.dataset.startHomeworkCourse);
        return;
      }
      const closeHomeworkStart = event.target.closest("[data-close-homework-start]");
      if (closeHomeworkStart) {
        event.preventDefault();
        homeworkStartModalOpen = false;
        renderHomeworkStartModal();
        return;
      }
      const closeHomeworkPdf = event.target.closest("[data-close-homework-pdf]");
      if (closeHomeworkPdf) {
        event.preventDefault();
        homeworkPdfModalOpen = false;
        renderHomeworkPdfModal();
        return;
      }
      const closeHomeworkPdfPreviewButton = event.target.closest("[data-close-homework-pdf-preview]");
      if (closeHomeworkPdfPreviewButton) {
        event.preventDefault();
        closeHomeworkPdfPreview();
        return;
      }
      const openHomeworkPdfButton = event.target.closest("[data-open-homework-pdf]");
      if (openHomeworkPdfButton) {
        event.preventDefault();
        const assignment = homeworkAssignmentsForUser().find((item) => item.id === openHomeworkPdfButton.dataset.openHomeworkPdf);
        if (assignment) await openHomeworkPdfPreview(assignment);
        return;
      }
      const openHomeworkAnswerButton = event.target.closest("[data-open-homework-answer]");
      if (openHomeworkAnswerButton) {
        event.preventDefault();
        const assignment = homeworkAssignmentsForUser().find((item) => item.id === openHomeworkAnswerButton.dataset.openHomeworkAnswer);
        if (assignment) await openHomeworkPdfPreview(assignment, "answerPdf");
        return;
      }
      const submitHomeworkPdfButton = event.target.closest("[data-submit-homework-pdf]");
      if (submitHomeworkPdfButton) {
        event.preventDefault();
        const assignment = homeworkAssignmentsForUser().find((item) => item.id === submitHomeworkPdfButton.dataset.submitHomeworkPdf);
        if (!assignment) return;
        window.TochkaHomeworkSubmission.open(assignment, () => {
          renderHomework();
          renderHomeDashboard();
          renderGreeting();
        });
        return;
      }
      const openHomeworkReview = event.target.closest("[data-review-homework]");
      if (openHomeworkReview) {
        event.preventDefault();
        openHomeworkReviewModal(openHomeworkReview.dataset.reviewHomework, openHomeworkReview.dataset.reviewStudent || "");
        return;
      }
      const selectHomeworkReviewStudent = event.target.closest("[data-review-homework-student]");
      if (selectHomeworkReviewStudent) {
        event.preventDefault();
        homeworkReviewStudentId = selectHomeworkReviewStudent.dataset.reviewHomeworkStudent;
        homeworkReviewFlashMessage = "";
        renderHomeworkReviewModal();
        return;
      }
      const closeHomeworkReview = event.target.closest("[data-close-homework-review]");
      if (closeHomeworkReview) {
        event.preventDefault();
        homeworkReviewAssignmentId = "";
        homeworkReviewStudentId = "";
        renderHomeworkReviewModal();
        return;
      }
      const openHomeworkButton = event.target.closest("[data-open-homework]");
      if (openHomeworkButton) {
        event.preventDefault();
        const assignment = homeworkAssignmentsForUser().find((item) => item.id === openHomeworkButton.dataset.openHomework);
        if (assignment) {
          if (isPdfHomework(assignment)) await openHomeworkPdfPreview(assignment);
          else openCourseInCabinet(assignment.courseSlug, { returnTab: "homework", assignmentId: assignment.id });
        }
        return;
      }
      const deleteHomeworkButton = event.target.closest("[data-delete-homework]");
      if (deleteHomeworkButton) {
        event.preventDefault();
        const assignment = homeworkAssignmentsForUser().find((item) => item.id === deleteHomeworkButton.dataset.deleteHomework);
        if (assignment && confirm(`Убрать «${assignment.title || "Домашняя работа"}» из активных? Сданные работы и оценки останутся в архиве учеников.`)) {
          await auth.deleteHomeworkAssignment(assignment.id);
          if (assignment.pdf?.id && !homeworkAssignmentsForUser().some(item => item.id === assignment.id)) homeworkFiles?.remove?.(assignment.pdf.id).catch(() => {});
          renderHomework();
          renderHomeDashboard();
          renderGreeting();
          renderTeacherPanel();
        }
        return;
      }
      const selectVisibleButton = event.target.closest("[data-homework-select-visible]");
      if (selectVisibleButton) {
        event.preventDefault();
        const shouldClear = selectVisibleButton.dataset.homeworkSelectVisible === "clear";
        $$('[data-homework-task-select]').forEach((input) => {
          const id = String(input.dataset.homeworkTaskSelect);
          if (shouldClear) homeworkTaskSelection.delete(id);
          else homeworkTaskSelection.add(id);
        });
        homeworkFlashMessage = "";
        refreshHomeworkSelectionUi();
        return;
      }
      const clearHomeworkSelection = event.target.closest("[data-homework-clear-selection]");
      if (clearHomeworkSelection) {
        event.preventDefault();
        homeworkTaskSelection.clear();
        homeworkFlashMessage = "";
        refreshHomeworkSelectionUi();
        return;
      }
      const openHomeworkAssign = event.target.closest("[data-open-homework-assign]");
      if (openHomeworkAssign) {
        event.preventDefault();
        openHomeworkAssignModal();
        return;
      }
      const closeHomeworkAssign = event.target.closest("[data-close-homework-assign]");
      if (closeHomeworkAssign) {
        event.preventDefault();
        homeworkAssignModalOpen = false;
        renderHomeworkAssignModal();
        return;
      }
      if (event.target.classList?.contains("homework-assign-backdrop")) {
        if (event.target.id === "homeworkStartModal") {
          homeworkStartModalOpen = false;
          renderHomeworkStartModal();
        } else if (event.target.id === "homeworkReviewModal") {
          homeworkReviewAssignmentId = "";
          homeworkReviewStudentId = "";
          renderHomeworkReviewModal();
        } else if (event.target.id === "homeworkPdfModal") {
          homeworkPdfModalOpen = false;
          renderHomeworkPdfModal();
        } else if (event.target.id === "homeworkPdfPreview") {
          closeHomeworkPdfPreview();
        } else {
          homeworkAssignModalOpen = false;
          renderHomeworkAssignModal();
        }
        return;
      }
      const mathToggle = event.target.closest("[data-dashboard-math-toggle]");
      if (mathToggle) {
        event.preventDefault();
        const helper = mathToggle.closest("[data-dashboard-math-helper]");
        const panel = helper?.querySelector("[data-dashboard-math-panel]");
        const expanded = mathToggle.getAttribute("aria-expanded") === "true";
        mathToggle.setAttribute("aria-expanded", expanded ? "false" : "true");
        if (panel) panel.hidden = expanded;
        return;
      }
      const mathInsert = event.target.closest("[data-dashboard-math-insert]");
      if (mathInsert) {
        event.preventDefault();
        const row = mathInsert.closest(".student-course-answer-row");
        insertIntoInput(rowAnswerInput(row), mathInsert.dataset.dashboardMathInsert, mathInsert.dataset.cursorBack);
        return;
      }
      const mathAction = event.target.closest("[data-dashboard-math-action='backspace']");
      if (mathAction) {
        event.preventDefault();
        const input = rowAnswerInput(mathAction.closest(".student-course-answer-row"));
        if (!input) return;
        const start = Number.isFinite(input.selectionStart) ? input.selectionStart : input.value.length;
        const end = Number.isFinite(input.selectionEnd) ? input.selectionEnd : start;
        if (start !== end) input.setRangeText("", start, end, "end");
        else if (start > 0) input.setRangeText("", start - 1, start, "end");
        input.focus();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      const courseCheckButton = event.target.closest("[data-course-check-task]");
      if (courseCheckButton) {
        event.preventDefault();
        if (courseCheckButton.dataset.saving) return;
        courseCheckButton.dataset.saving = "1";
        courseCheckButton.disabled = true;
        try { await handleCourseTaskCheck(courseCheckButton); }
        catch (error) {
          const row = courseCheckButton.closest(".student-course-answer-row");
          row?.classList.remove("is-correct", "is-manual");
          const message = row?.querySelector(".answer-status");
          if (message) message.textContent = error.message;
        } finally {
          delete courseCheckButton.dataset.saving;
          const input = rowAnswerInput(courseCheckButton.closest(".student-course-answer-row"));
          courseCheckButton.disabled = Boolean(input?.disabled);
        }
        return;
      }
      const courseLink = event.target.closest('a[href^="courses/"]');
      if (courseLink && !courseLink.matches("[data-course-external]") && openCourseInCabinet(courseLink.getAttribute("href"))) {
        event.preventDefault();
        return;
      }
      const backButton = event.target.closest("[data-course-back]");
      if (backButton) {
        savePracticalScroll(courseBySlug(activeCourseSlug));
        switchTab(courseReturnTab || "home");
        return;
      }
      if (event.target.closest("[data-schedule-today]")) {
        selectedDate = toDateKey(new Date());
        activeScheduleSlot = null;
        renderSchedule();
        saveAppState();
        return;
      }
      const weekNav = event.target.closest("[data-schedule-week-nav]");
      if (weekNav) {
        event.preventDefault();
        const date = fromDateKey(selectedDate);
        if (calendarView === "month") { date.setDate(1); date.setMonth(date.getMonth() + Math.sign(Number(weekNav.dataset.scheduleWeekNav))); }
        else date.setDate(date.getDate() + Number(weekNav.dataset.scheduleWeekNav || 0));
        selectedDate = toDateKey(date);
        activeScheduleSlot = null;
        renderSchedule();
        return;
      }
      const closeSlotPopover = event.target.closest("[data-close-slot-popover]");
      if (closeSlotPopover) {
        event.preventDefault();
        activeScheduleSlot = null;
        renderSchedule();
        return;
      }
      const closeScheduleModal = event.target.closest("[data-close-schedule-modal]");
      if (closeScheduleModal) {
        event.preventDefault();
        if ($("#scheduleAddForm")?.dataset.saving) return;
        scheduleModalOpen = false;
        scheduleEditing = null;
        renderSchedule();
        return;
      }
      if (event.target.classList?.contains("schedule-modal-backdrop")) {
        if ($("#scheduleAddForm")?.dataset.saving) return;
        scheduleModalOpen = false;
        scheduleEditing = null;
        renderSchedule();
        return;
      }
      const openLessonModal = event.target.closest("[data-open-lesson-modal]");
      if (openLessonModal) {
        event.preventDefault();
        scheduleEditing = null;
        if (!openLessonModal.closest('[data-student-panel="schedule"]')) {
          selectedDate = toDateKey(new Date());
          activeScheduleSlot = null;
          switchTab("schedule");
        }
        if (!activeScheduleSlot) activeScheduleSlot = { date: selectedDate, time: "16:00" };
        scheduleModalOpen = true;
        renderSchedule();
        return;
      }
      const openEventModal = event.target.closest("[data-open-event-modal]");
      if (openEventModal) {
        event.preventDefault();
        if (!activeScheduleSlot) activeScheduleSlot = { date: selectedDate, time: "16:00" };
        scheduleModalOpen = true;
        renderSchedule();
        return;
      }
      const openBookingSlot = event.target.closest("[data-open-booking-slot]");
      if (openBookingSlot) {
        event.preventDefault();
        const slot = activeScheduleSlot || { date: selectedDate, time: "16:00" };
        const events = readScheduleEvents();
        events.push({
          id: `open-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          date: slot.date,
          time: slot.time,
          duration: "60 мин",
          studentId: "all",
          course: courses[0]?.slug || "",
          title: "Открыто для записи",
          type: "open",
          createdAt: new Date().toISOString()
        });
        try { await writeScheduleEvents(events); }
        catch (error) { window.TochkaTeacherWorkspace?.notify(error.message); return; }
        selectedDate = slot.date;
        activeScheduleSlot = null;
        renderSchedule();
        renderToday();
        return;
      }
      const slot = event.target.closest("[data-calendar-slot]");
      if (slot) {
        if (Date.now() < suppressScheduleClickUntil) return;
        event.preventDefault();
        activeScheduleSlot = { date: slot.dataset.slotDate, time: slot.dataset.slotTime, calendarDate: slot.dataset.slotCalendarDate, logicalMinutes: Number(slot.dataset.slotMinutes) };
        selectedDate = slot.dataset.slotCalendarDate || slot.dataset.slotDate || selectedDate;
        renderSchedule();
        return;
      }
      const topicToggle = event.target.closest("[data-practical-topic-toggle]");
      if (topicToggle) {
        event.preventDefault();
        const scrollSnapshot = captureCourseScroll();
        const topic = topicToggle.dataset.practicalTopicToggle;
        expandedPracticalTopic = expandedPracticalTopic === topic ? "" : topic;
        const course = courseBySlug(activeCourseSlug);
        if (course) renderCourseTaskView(course);
        restoreCourseScroll(scrollSnapshot, { keepFeed: true });
        return;
      }
      const practicalNumberButton = event.target.closest("[data-practical-number]");
      if (practicalNumberButton) {
        event.preventDefault();
        const scrollSnapshot = captureCourseScroll();
        activePracticalTopic = practicalNumberButton.dataset.practicalTopic;
        expandedPracticalTopic = activePracticalTopic;
        activePracticalNumber = practicalNumberButton.dataset.practicalNumber;
        const course = courseBySlug(activeCourseSlug);
        if (course) renderCourseTaskView(course);
        restoreCourseScroll(scrollSnapshot);
        return;
      }
      const courseNumberButton = event.target.closest("[data-course-number]");
      const trialVariantButton = event.target.closest("[data-trial-variant]");
      if (trialVariantButton) {
        event.preventDefault();
        const scrollSnapshot = captureCourseScroll();
        activeTrialVariant = trialVariantButton.dataset.trialVariant;
        const course = courseBySlug(activeCourseSlug);
        if (course) renderCourseTaskView(course);
        restoreCourseScroll({ ...scrollSnapshot, feedTop: 0 });
        return;
      }
      if (courseNumberButton) {
        event.preventDefault();
        const scrollSnapshot = captureCourseScroll();
        activeCourseNumber = courseNumberButton.dataset.courseNumber;
        activeCourseGroup = "";
        const course = courseBySlug(activeCourseSlug);
        if (course) renderCourseTaskView(course);
        restoreCourseScroll({ ...scrollSnapshot, groupsTop: 0, feedTop: 0 });
        return;
      }
      const groupButton = event.target.closest("[data-course-group]");
      if (groupButton) {
        event.preventDefault();
        const scrollSnapshot = captureCourseScroll();
        const course = courseBySlug(activeCourseSlug);
        if (course) renderCourseTaskView(course, groupButton.dataset.courseGroup);
        restoreCourseScroll(scrollSnapshot);
        return;
      }
      const dateButton = event.target.closest("[data-schedule-date]");
      if (dateButton) {
        selectedDate = dateButton.dataset.scheduleDate;
        activeScheduleSlot = null;
        renderSchedule();
        switchTab("schedule");
        return;
      }
      const deleteButton = event.target.closest("[data-delete-event]");
      if (deleteButton) deleteScheduleEvent(deleteButton.dataset.deleteEvent, deleteButton.dataset.lessonDate || "");
    });

    document.addEventListener("submit", (event) => {
      const pdfForm = event.target.closest("#homeworkPdfForm");
      if (pdfForm) {
        event.preventDefault();
        savePdfHomeworkAssignment(pdfForm);
        return;
      }
      const reviewForm = event.target.closest("#homeworkReviewForm");
      if (reviewForm) {
        event.preventDefault();
        saveHomeworkReview(reviewForm);
        return;
      }
      const quickGroupForm = event.target.closest("#homeworkQuickGroupForm");
      if (quickGroupForm) {
        event.preventDefault();
        saveQuickHomeworkGroup(quickGroupForm);
        return;
      }
      const homeworkForm = event.target.closest("#homeworkAssignForm");
      if (homeworkForm) {
        event.preventDefault();
        saveHomeworkAssignment(homeworkForm);
        return;
      }
      const form = event.target.closest("#scheduleAddForm");
      if (!form) return;
      event.preventDefault();
      saveScheduleEvent(form);
    });

    document.addEventListener("change", async (event) => {
      if (event.target.matches('#scheduleAddForm [name="repeatType"]')) {
        const form = event.target.closest("form");
        form.querySelector("[data-repeat-until]").hidden = form.elements.repeatType.value !== "regular";
        form.elements.repeatUntil.required = form.elements.repeatType.value === "regular";
        return;
      }
      const pdfInput = event.target.closest("#homeworkPdfForm input[type='file']");
      if (pdfInput) {
        const file = pdfInput.files?.[0];
        const isAnswer = pdfInput.name === "answerPdfFile";
        const label = $(isAnswer ? "[data-homework-answer-name]" : "[data-homework-pdf-name]", pdfInput.closest("form"));
        if (label) label.textContent = file ? `${file.name} · ${homeworkFiles?.formatSize?.(file.size) || "PDF"}` : (isAnswer ? "Необязательно · ученики этот файл не увидят" : "До 25 МБ · файл сохранится в кабинете");
        return;
      }
      const homeworkTaskInput = event.target.closest("[data-homework-task-select]");
      if (homeworkTaskInput) {
        const id = String(homeworkTaskInput.dataset.homeworkTaskSelect);
        if (homeworkTaskInput.checked) homeworkTaskSelection.add(id);
        else homeworkTaskSelection.delete(id);
        homeworkFlashMessage = "";
        refreshHomeworkSelectionUi();
        return;
      }
      const solutionInput = event.target.closest("[data-dashboard-solution-file]");
      if (solutionInput) {
        await handleCourseSolutionFile(solutionInput);
        return;
      }
    });
  }

  function setupAutoSidebar() {
    const shell = $(".student-app-shell");
    const sidebar = $(".student-sidebar");
    const toggle = $("[data-sidebar-toggle]");
    if (!shell || !sidebar) return;
    shell.classList.remove("is-auto-sidebar", "is-sidebar-collapsed");
    if (toggle) toggle.hidden = true;
  }

  window.TochkaTeacherWorkspace?.init({
    submission: assignmentSubmissionForStudent,
    queueCount: () => teacherHomeworkQueue().length,
    assign: openHomeworkStartModal,
    review: openHomeworkReviewModal,
    statistics(studentId) { window.TochkaTeacherStatistics?.selectStudent(studentId); switchTab("statistics"); },
    showQueue() { teacherHomeworkFilter = "waiting"; renderHomework(); switchTab("homework"); },
    lesson(studentId) {
      selectedDate = toDateKey(new Date());
      activeScheduleSlot = { date: selectedDate, time: "16:00" };
      scheduleModalOpen = true;
      switchTab("schedule");
      renderSchedule();
      const input = $('#scheduleAddForm [name="studentId"]');
      if (input) input.value = studentId;
    },
    refresh() {
      students = auth.students();
      parents = auth.parents();
      groups = auth.groups();
      renderPanels();
    }
  });
  if (isTeacherPreview) {
    const banner = document.createElement("div");
    banner.className = "teacher-preview-banner";
    banner.innerHTML = `<div><span>Тестовый режим · <b>${escapeHtml(userName)}</b></span><small>Результаты ученика не меняются</small></div><div class="teacher-preview-actions"><button class="teacher-link" data-reset-teacher-preview>Начать заново</button><button class="teacher-link" data-return-teacher-preview>Вернуться к преподавателю</button></div>`;
    $(".student-workspace").prepend(banner);
  }
  if (user?.role === "student") {
    const seasonHome = $("#seasonHome"), courseCard = $(".student-courses-card");
    if (seasonHome && courseCard) courseCard.before(seasonHome);
  }
  const multiplicationLink = $("[data-multiplication-link]");
  if (multiplicationLink) {
    if (["student", "teacher"].includes(user?.role)) multiplicationLink.hidden = false;
    else multiplicationLink.remove();
  }
  window.TochkaStudentProfile?.init({
    assignments: homeworkAssignmentsForUser, submission: assignmentSubmissionForStudent,
    tasks: assignmentTasks, statement: renderHomeworkTaskStatement, sourceLabel: homeworkSourceLabel,
    events: visibleScheduleEvents, openLesson, switchTab,
    openPdf: openHomeworkPdfPreview
  });
  if (isTeacher) {
    const control = document.createElement("div");
    control.className = "exam-switch";
    control.setAttribute("role", "group");
    control.setAttribute("aria-label", "Программа обучения");
    control.innerHTML = ["oge", "ege"].map(value => `<button type="button" data-exam-mode="${value}" aria-pressed="${examMode === value}">${value === "oge" ? "ОГЭ" : "ЕГЭ"}</button>`).join("");
    $(".student-top-actions").appendChild(control);
    control.addEventListener("click", event => {
      const button = event.target.closest("[data-exam-mode]"); if (!button) return;
      examMode = button.dataset.examMode; localStorage.setItem("tochka-exam-mode", examMode);
      control.querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item.dataset.examMode === examMode)));
      const activePanel = $(".student-tab-panel.is-active")?.dataset.studentPanel;
      renderCourses(); renderTasksPanel();
      if (activePanel === "statistics") window.TochkaTeacherStatistics?.render();
      else if (activePanel === "tasks" || activePanel === "course") switchTab("tasks");
    });
  }
  document.addEventListener("change", event => {
    if (event.target.matches("[data-calendar-view]")) {calendarView=event.target.value; localStorage.setItem("tochka-calendar-view",calendarView);activeScheduleSlot=null;renderSchedule();}
    if (event.target.matches("[data-calendar-date]") && event.target.value) {selectedDate=event.target.value;activeScheduleSlot=null;renderSchedule();}
    if (event.target.matches('select[data-schedule-filter]')) { scheduleFilters[event.target.dataset.scheduleFilter] = event.target.value; renderSchedule(); }
    if (event.target.matches('#scheduleAddForm [name="participantType"]')) { const form=event.target.form; form.querySelector('.schedule-student-field').hidden=event.target.value==='group'; form.querySelector('.schedule-group-field').hidden=event.target.value!=='group'; }
  });
  document.addEventListener("click", event => {
    if (event.target.closest("[data-working-hours]")) { openWorkingHours(); return; }
    if (event.target.closest("[data-copy-schedule-week]")) { copyScheduleWeek(); return; }
    const view = event.target.closest('button[data-calendar-view]');
    if (view) { calendarView=view.dataset.calendarView; localStorage.setItem("tochka-calendar-view",calendarView); activeScheduleSlot=null; renderSchedule(); return; }
    const filter = event.target.closest('button[data-schedule-filter]');
    if (filter) { scheduleFilters[filter.dataset.scheduleFilter]=filter.dataset.value; renderSchedule(); return; }
    const day=event.target.closest("[data-calendar-open-day]");
    if(day){selectedDate=day.dataset.calendarOpenDay;calendarView="day";activeScheduleSlot=null;renderSchedule();}
  });
  document.addEventListener("input", event => {
    if (event.target.matches("[data-schedule-search]")) { scheduleFilters.query=event.target.value; const position=event.target.selectionStart; renderSchedule(); const input=$("[data-schedule-search]"); input?.focus(); input?.setSelectionRange(position,position); }
  });
  document.addEventListener("dragstart", event => {
    const card=event.target.closest("[data-calendar-event]"); if(!isTeacher||!card) return;
    scheduleDrag={type:"event",id:card.dataset.calendarEvent,date:card.dataset.lessonDate}; event.dataTransfer.effectAllowed="move"; card.classList.add("is-dragging");
  });
  document.addEventListener("dragend", event => { event.target.closest("[data-calendar-event]")?.classList.remove("is-dragging"); scheduleDrag=null; });
  document.addEventListener("dragover", event => { if(scheduleDrag?.type!=="event") return; const body=event.target.closest("[data-calendar-date-body]"); if(body){event.preventDefault();event.dataTransfer.dropEffect="move";} });
  document.addEventListener("drop", async event => {
    const body=event.target.closest("[data-calendar-date-body]"); if(!body||scheduleDrag?.type!=="event") return; event.preventDefault();
    const rect=body.getBoundingClientRect(), start=Number(body.dataset.calendarStart), minutes=Math.max(start,Math.min(25*60-15,start+Math.round((event.clientY-rect.top)/72*60/15)*15));
    const target=calendarSlot(body.dataset.calendarDateBody,minutes),moving={...scheduleDrag}; scheduleDrag=null; await moveScheduleOccurrence(moving.id,moving.date,target.date,target.time);
  });
  document.addEventListener("pointerdown", event => {
    const resize=event.target.closest("[data-resize-event]");
    if(resize&&isTeacher){ event.preventDefault(); const source=readScheduleEvents().find(item=>item.id===resize.dataset.resizeEvent); if(!source)return; scheduleDrag={type:"resize",id:source.id,date:resize.dataset.lessonDate,startY:event.clientY,duration:durationToMinutes(window.TochkaSchedule.occurrence(source,resize.dataset.lessonDate)?.duration||source.duration)}; resize.setPointerCapture?.(event.pointerId); return; }
    const slot=event.target.closest("[data-calendar-slot]"); if(slot&&isTeacher&&event.button===0){ const minutes=Number(slot.dataset.slotMinutes); scheduleDrag={type:"select",calendarDate:slot.dataset.slotCalendarDate,date:slot.dataset.slotDate,start:minutes,end:minutes+15}; }
  });
  document.addEventListener("pointerover", event => { if(scheduleDrag?.type!=="select")return; const slot=event.target.closest("[data-calendar-slot]"); if(slot&&slot.dataset.slotCalendarDate===scheduleDrag.calendarDate) scheduleDrag.end=Number(slot.dataset.slotMinutes)+15; });
  document.addEventListener("pointerup", async event => {
    if(scheduleDrag?.type==="resize"){ const drag={...scheduleDrag}; scheduleDrag=null; const delta=Math.round((event.clientY-drag.startY)/72*60/15)*15, duration=Math.max(15,Math.min(240,drag.duration+delta)); const source=window.TochkaSchedule.occurrence(readScheduleEvents().find(item=>item.id===drag.id),drag.date); const viewed=window.TochkaSchedule.viewerOccurrence(source,viewerTimeZone); await moveScheduleOccurrence(drag.id,drag.date,viewed?.displayDate||drag.date,viewed?.displayTime||source?.time||"16:00",duration); suppressScheduleClickUntil=Date.now()+300; return; }
    if(scheduleDrag?.type==="select"&&scheduleDrag.end-scheduleDrag.start>15){ const drag={...scheduleDrag},slot=calendarSlot(drag.calendarDate,drag.start); scheduleDrag=null; activeScheduleSlot={date:slot.date,time:slot.time,calendarDate:drag.calendarDate,logicalMinutes:drag.start,duration:drag.end-drag.start}; selectedDate=drag.calendarDate; scheduleEditing=null; scheduleModalOpen=true; suppressScheduleClickUntil=Date.now()+300; renderSchedule(); }
    else if(scheduleDrag?.type==="select") scheduleDrag=null;
  });
  renderPanels();
  window.addEventListener("tochka:remote-update", () => {
    if (auth.previewInfo()) return;
    students = auth.students();
    parents = auth.parents();
    groups = auth.groups();
    refreshAvailableCourses();
    const accessRemoved = !isTeacher && activeCourseSlug && !activeHomeworkAssignmentId && !availableCourses.some(course => course.slug === activeCourseSlug);
    if (accessRemoved) {
      activeCourseSlug = "";
      activeCourseGroup = "";
      activeCourseNumber = "";
    }
    renderPanels();
    if (accessRemoved) switchTab("tasks");
    if (activeHomeworkAssignmentId) refreshHomeworkRunner();
  });
  bindEvents();
  restoreLastView();
  document.documentElement.classList.remove("student-booting");
})();
