(function () {
  const USERS_KEY = "tochka-users-v1";
  const CURRENT_KEY = "tochka-current-user-v1";
  const OWNER_KEY = "tochka-owner-session-v1";
  const AUTO_LOGIN_DISABLED_KEY = "tochka-local-auto-login-disabled";
  const ATTEMPTS_STORAGE = "tochka-attempts-v1";
  const DIAGNOSTICS_STORAGE = "tochka-diagnostics-v1";
  const GROUPS_KEY = "tochka-groups-v1";
  const HOMEWORK_KEY = "tochka-homework-assignments-v1";
  const MAX_ANSWER_CHECKS = 3;
  const teacherId = "teacher-main";
  const realStorage = window.TochkaRemote?.storage || window.localStorage;
  const previewKey = "tochka-preview-session-v2";
  const previewPrefix = "tochka-preview-data:";
  let previewEnded = false;
  function previewInfo() {
    try {
      const info = JSON.parse(sessionStorage.getItem(previewKey));
      return info?.userId && info?.fileDb ? info : null;
    } catch (_) { return null; }
  }
  // Copy-on-write storage keeps test changes in this tab, never in pupil data.
  const localStorage = {
    getItem(key) {
      const preview = previewInfo();
      if (!preview) return realStorage.getItem(key);
      if (key === CURRENT_KEY) return preview.userId;
      if (key === OWNER_KEY) return teacherId;
      const value = sessionStorage.getItem(previewPrefix + key);
      return value === null ? realStorage.getItem(key) : JSON.parse(value);
    },
    setItem(key, value) {
      if (previewInfo()) sessionStorage.setItem(previewPrefix + key, JSON.stringify(String(value)));
      else if (!previewEnded) realStorage.setItem(key, value);
    },
    removeItem(key) {
      if (previewInfo()) sessionStorage.setItem(previewPrefix + key, "null");
      else if (!previewEnded) realStorage.removeItem(key);
    }
  };
  function clearPreview() {
    const info = previewInfo();
    if (info) previewEnded = true;
    const keys = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index));
    keys.filter(key => key?.startsWith(previewPrefix)).forEach(key => sessionStorage.removeItem(key));
    sessionStorage.removeItem(previewKey);
    if (info?.fileDb) window.indexedDB?.deleteDatabase(info.fileDb);
  }
  function startPreview(userId, returnUrl = "index.html?tab=teacher") {
    clearPreview();
    sessionStorage.setItem(previewKey, JSON.stringify({ userId, returnUrl, fileDb: "tochka-preview-files-" + crypto.randomUUID() }));
    previewEnded = false;
  }
  function resetPreview() {
    const info = previewInfo();
    if (!info) return false;
    startPreview(info.userId, info.returnUrl);
    writeLog(ATTEMPTS_STORAGE, readLog(ATTEMPTS_STORAGE).filter(item => item.userId !== info.userId), 20000);
    writeLog(DIAGNOSTICS_STORAGE, readLog(DIAGNOSTICS_STORAGE).filter(item => item.userId !== info.userId), 2000);
    writeHomeworkAssignments(readHomeworkAssignments().map(assignment => {
      const submissions = { ...assignment.submissions }, reviews = { ...assignment.reviews };
      delete submissions[info.userId];
      delete reviews[info.userId];
      return { ...assignment, submissions, reviews };
    }));
    Array.from({ length: realStorage.length }, (_, index) => realStorage.key(index))
      .filter(key => key?.startsWith(`tochka-course-${info.userId}-`) || key?.startsWith(`tochka-draft-${info.userId}-`) || key?.startsWith(`tochka-reveal-${info.userId}-`))
      .forEach(key => localStorage.removeItem(key));
    return true;
  }
  const defaultSchedule = {
    "oge-1-5-2026": 0,
    "oge-past-variants": 0,
    "oge-algebra-2026": 3,
    "oge-geometry-2026": 6,
    "oge-express-2026": 8
  };
  const scriptUrl = new URL(document.currentScript.src, window.location.href);
  const rootUrl = new URL("./", scriptUrl);

  function url(path) {
    return new URL(path, rootUrl).href;
  }

  function hashPassword(value) {
    let hash = 2166136261;
    const text = "tochka-oge-" + String(value || "");
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function readUsers() {
    try {
      const users = JSON.parse(localStorage.getItem(USERS_KEY));
      return Array.isArray(users) ? users : [];
    } catch (_) {
      return [];
    }
  }

  function writeUsers(users) {
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  }

  function readGroups() {
    try {
      const groups = JSON.parse(localStorage.getItem(GROUPS_KEY));
      return Array.isArray(groups) ? groups : [];
    } catch (_) {
      return [];
    }
  }

  function writeGroups(groups) {
    localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
  }

  function readHomeworkAssignments() {
    try {
      const assignments = JSON.parse(localStorage.getItem(HOMEWORK_KEY));
      return Array.isArray(assignments) ? assignments : [];
    } catch (_) {
      return [];
    }
  }

  function writeHomeworkAssignments(assignments) {
    localStorage.setItem(HOMEWORK_KEY, JSON.stringify(assignments));
  }

  function todayValue() {
    const date = new Date();
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
  }

  function ensureDefaults() {
    const users = readUsers();
    if (!users.some((user) => user.id === teacherId)) {
      users.unshift({
        id: teacherId,
        role: "teacher",
        name: "Преподаватель",
        login: "teacher",
        startDate: todayValue(),
        fullAccess: true,
        schedule: { ...defaultSchedule },
        createdAt: new Date().toISOString()
      });
      writeUsers(users);
    }
  }

  function currentUser() {
    const id = localStorage.getItem(CURRENT_KEY);
    return readUsers().find((user) => user.id === id) || null;
  }

  function elapsedWeek(user) {
    const start = new Date(`${user.startDate || todayValue()}T00:00:00`);
    const now = new Date();
    return Math.max(0, Math.floor((now.getTime() - start.getTime()) / (7 * 24 * 60 * 60 * 1000)));
  }

  function unlockDate(user, week) {
    const date = new Date(`${user.startDate || todayValue()}T00:00:00`);
    date.setDate(date.getDate() + Number(week || 0) * 7);
    return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
  }

  function accessState(slug, user = currentUser()) {
    if (!user) return { allowed: false, reason: "Войди или зарегистрируйся", unlockWeek: null, unlockDate: null };
    if (user.role === "parent") return { allowed: false, reason: "Родительский аккаунт только для просмотра результатов", unlockWeek: null, unlockDate: null };
    if (user.role === "teacher" || user.fullAccess) return { allowed: true, reason: "Полный доступ", unlockWeek: 0, unlockDate: null };
    const course = (window.OGE_COURSES || []).find(item => item.slug === slug || String(item.id) === String(slug));
    const courseKeys = new Set([String(slug), String(course?.slug || ""), String(course?.id || "")].filter(Boolean));
    const hasCourse = values => (values || []).some(value => courseKeys.has(String(value)));
    const directAccess = hasCourse(user.courseSlugs);
    const groupAccess = groupsForStudent(user.id).some(group => hasCourse(group.courseSlugs));
    if (!directAccess && !groupAccess) return { allowed: false, reason: "Курс не назначен", unlockWeek: null, unlockDate: null };
    return { allowed: true, reason: directAccess ? "Назначен лично" : "Назначен группе", unlockWeek: 0, unlockDate: null };
  }

  function progressKey(slug, userId) {
    const user = userId ? readUsers().find((item) => item.id === userId) : currentUser();
    const id = user?.id || "guest";
    const key = `tochka-course-${id}-${slug}`;
    if (user?.role === "teacher" && !localStorage.getItem(key)) {
      const legacy = localStorage.getItem(`tochka-course-${slug}`);
      if (legacy) localStorage.setItem(key, legacy);
    }
    return key;
  }

  function readLog(key) {
    try {
      const items = JSON.parse(localStorage.getItem(key));
      return Array.isArray(items) ? items : [];
    } catch (_) {
      return [];
    }
  }

  function writeLog(key, items, limit) {
    localStorage.setItem(key, JSON.stringify(items.slice(-limit)));
  }

  function attemptState(courseSlug, taskId, assignmentId = "", userId = currentUser()?.id, source = null) {
    const expectedAssignment = String(assignmentId || "");
    const rows = (source || readLog(ATTEMPTS_STORAGE)).filter((item) =>
      item.userId === userId &&
      String(item.courseSlug || "") === String(courseSlug || "") &&
      String(item.taskId || "") === String(taskId || "") &&
      String(item.assignmentId || "") === expectedAssignment &&
      item.status !== "photo_missing"
    ).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const checks = rows.filter((item) => item.correct === true || item.correct === false);
    const correct = checks.some((item) => item.correct === true);
    const manual = rows.some((item) => item.correct === null && item.status === "manual");
    const used = Math.min(MAX_ANSWER_CHECKS, checks.length);
    return {
      rows,
      latest: rows[0] || null,
      used,
      remaining: Math.max(0, MAX_ANSWER_CHECKS - used),
      correct,
      manual,
      locked: correct || manual || used >= MAX_ANSWER_CHECKS
    };
  }

  function recordAttempt(data) {
    const user = currentUser();
    if (!user || !data?.taskId) return null;
    const attempts = readLog(ATTEMPTS_STORAGE);
    const state = attemptState(data.courseSlug, data.taskId, data.assignmentId, user.id, attempts);
    const consumesCheck = data.status !== "photo_missing" && (data.correct === true || data.correct === false);
    if (user.role === "student" && !previewInfo() && data.status !== "photo_missing") {
      if (state.correct) throw new Error("Ответ уже засчитан как верный");
      if (state.manual) throw new Error("Решение уже отправлено преподавателю");
      if (consumesCheck && state.used >= MAX_ANSWER_CHECKS) throw new Error("Три проверки использованы. Повторное решение закрыто");
    }
    const attemptNumber = consumesCheck ? state.used + 1 : state.rows.length + 1;
    const record = {
      id: `attempt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      userName: user.name,
      attemptNumber,
      timestamp: new Date().toISOString(),
      courseSlug: data.courseSlug || "",
      assignmentId: String(data.assignmentId || ""),
      taskId: data.taskId,
      ogeNumber: data.ogeNumber,
      topic: data.topic || "",
      value: String(data.value ?? ""),
      correctAnswer: String(data.correctAnswer ?? ""),
      correct: data.correct === true ? true : data.correct === false ? false : null,
      status: data.status || (data.correct ? "correct" : "wrong"),
      source: data.source || "trainer",
      teacherPreview: localStorage.getItem(OWNER_KEY) === teacherId,
      attachmentName: String(data.attachmentName ?? ""),
      attachmentDataUrl: String(data.attachmentDataUrl ?? "")
    };
    attempts.push(record);
    writeLog(ATTEMPTS_STORAGE, attempts, 20000);
    return record;
  }

  function attemptsFor(userId) {
    return readLog(ATTEMPTS_STORAGE).filter((item) => item.userId === userId && (!item.teacherPreview || previewInfo())).reverse().sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }

  function attemptOutcome(attempts, taskId = "", courseSlug = "", assignmentId = null) {
    const rows = (Array.isArray(attempts) ? attempts : []).filter((attempt) =>
      attempt.status !== "photo_missing" &&
      (!taskId || String(attempt.taskId || "") === String(taskId)) &&
      (!courseSlug || String(attempt.courseSlug || "") === String(courseSlug)) &&
      (assignmentId === null || String(attempt.assignmentId || "") === String(assignmentId || ""))
    ).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const latest = rows.at(-1);
    if (!latest) return { key: "new", label: "Нет ответа", checks: 0, latest: null };
    const checks = rows.filter(attempt => attempt.correct === true || attempt.correct === false);
    if (latest.correct === null) return { key: "manual", label: "Ручная проверка", checks: checks.length, latest };
    if (latest.correct === false) return { key: "wrong", label: `Ошибка · попытка ${checks.length} из ${MAX_ANSWER_CHECKS}`, checks: checks.length, latest };
    if (checks.length > 1) return { key: "retry", label: `Верно со ${checks.length}-й попытки`, checks: checks.length, latest };
    return { key: "correct", label: "Верно с первой попытки", checks: 1, latest };
  }

  function recordDiagnostic(data) {
    const user = currentUser();
    if (!user) return null;
    const diagnostics = readLog(DIAGNOSTICS_STORAGE);
    const existing = data.sessionId && diagnostics.find(item => item.userId === user.id && item.sessionId === data.sessionId);
    if (existing) return existing;
    const record = {
      sessionId: String(data.sessionId || ""),
      id: `diagnostic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      teacherPreview: Boolean(previewInfo()),
      userId: user.id,
      userName: user.name,
      timestamp: new Date().toISOString(),
      totalPercent: Number(data.totalPercent || 0),
      totalCorrect: Number(data.totalCorrect || 0),
      algebra: data.algebra || null,
      geometry: data.geometry || null,
      durationSeconds: Number(data.durationSeconds || 0),
      answers: Array.isArray(data.answers) ? data.answers : []
    };
    diagnostics.push(record);
    writeLog(DIAGNOSTICS_STORAGE, diagnostics, 2000);
    return record;
  }

  function diagnosticsFor(userId) {
    return readLog(DIAGNOSTICS_STORAGE).filter((item) => item.userId === userId && (!item.teacherPreview || previewInfo())).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }

  function uniqueLogin(login, exceptId) {
    const normalized = String(login || "").trim().toLowerCase();
    return normalized && !readUsers().some((user) => user.id !== exceptId && user.login.toLowerCase() === normalized);
  }

  function makeStudent(data) {
    const login = String(data.login || "").trim().toLowerCase();
    if (!data.name?.trim() || !login || !data.password) throw new Error("Заполни имя, логин и пароль");
    if (!uniqueLogin(login)) throw new Error("Такой логин уже занят");
    const student = {
      id: `student-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      role: "student",
      name: data.name.trim(),
      login,
      className: String(data.className || "Без класса").trim() || "Без класса",
      passwordHash: hashPassword(data.password),
      startDate: data.startDate || todayValue(),
      fullAccess: Boolean(data.fullAccess),
      courseSlugs: Array.from(new Set((Array.isArray(data.courseSlugs) ? data.courseSlugs : [data.courseSlugs]).filter(Boolean).map(String))),
      schedule: { ...defaultSchedule, ...(data.schedule || {}) },
      createdAt: new Date().toISOString()
    };
    const users = readUsers();
    users.push(student);
    writeUsers(users);
    return student;
  }

  function cleanStudentIds(ids) {
    const allowed = new Set(students().map((student) => student.id));
    return Array.from(new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(String))).filter((id) => allowed.has(id));
  }

  function makeParent(data) {
    const login = String(data.login || "").trim().toLowerCase();
    if (!data.name?.trim() || !login || !data.password) throw new Error("Заполни имя, логин и пароль родителя");
    if (!uniqueLogin(login)) throw new Error("Такой логин уже занят");
    const parent = {
      id: `parent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      role: "parent",
      name: data.name.trim(),
      login,
      passwordHash: hashPassword(data.password),
      studentIds: cleanStudentIds(data.studentIds || []),
      createdAt: new Date().toISOString()
    };
    const users = readUsers();
    users.push(parent);
    writeUsers(users);
    return parent;
  }

  function register(data) {
    const student = makeStudent({ ...data, className: data.className || "Самостоятельно" });
    localStorage.setItem(CURRENT_KEY, student.id);
    localStorage.setItem(AUTO_LOGIN_DISABLED_KEY, "1");
    return student;
  }

  function createStudent(data) {
    if (currentUser()?.role !== "teacher") throw new Error("Только преподаватель может создавать учеников");
    return makeStudent(data);
  }

  function createParent(data) {
    if (currentUser()?.role !== "teacher") throw new Error("Только преподаватель может создавать родителей");
    return makeParent(data);
  }

  function login(loginValue, password) {
    const loginName = String(loginValue || "").trim().toLowerCase();
    const user = readUsers().find((item) => item.login.toLowerCase() === loginName && item.passwordHash === hashPassword(password));
    if (!user) throw new Error("Неверный логин или пароль");
    clearPreview();
    previewEnded = false;
    localStorage.setItem(CURRENT_KEY, user.id);
    localStorage.removeItem(OWNER_KEY);
    localStorage.setItem(AUTO_LOGIN_DISABLED_KEY, "1");
    return user;
  }

  function logout() {
    if (previewInfo()) { clearPreview(); return; }
    localStorage.removeItem(CURRENT_KEY);
    localStorage.removeItem(OWNER_KEY);
    localStorage.setItem(AUTO_LOGIN_DISABLED_KEY, "1");
  }

  function students() {
    return readUsers().filter((user) => user.role === "student");
  }

  function parents() {
    return readUsers().filter((user) => user.role === "parent");
  }

  function childrenForParent(parent = currentUser()) {
    if (!parent || parent.role !== "parent") return [];
    const ids = new Set(parent.studentIds || []);
    return students().filter((student) => ids.has(student.id));
  }

  function parentsForStudent(studentId) {
    return parents().filter((parent) => Array.isArray(parent.studentIds) && parent.studentIds.includes(studentId));
  }

  function groups() {
    return readGroups();
  }

  function groupsForStudent(studentId) {
    return groups().filter((group) => Array.isArray(group.studentIds) && group.studentIds.includes(studentId));
  }

  function cleanGroupIds(ids) {
    const allowed = new Set(groups().map((group) => group.id));
    return Array.from(new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(String))).filter((id) => allowed.has(id));
  }

  function cleanTaskIds(ids) {
    return Array.from(new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(String)));
  }

  function cleanPdfMetadata(value) {
    if (!value || typeof value !== "object") return null;
    const id = String(value.id || "").trim();
    if (!id) return null;
    return {
      id,
      name: String(value.name || "homework.pdf").trim() || "homework.pdf",
      size: Math.max(0, Number(value.size || 0)),
      type: "application/pdf"
    };
  }

  function homeworkAssignments() {
    return readHomeworkAssignments().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  function homeworkForStudent(studentId) {
    const groupIds = new Set(groupsForStudent(studentId).map((group) => group.id));
    return homeworkAssignments().filter((assignment) => {
      if (assignment.submissions?.[studentId] || assignment.reviews?.[studentId]) return true;
      if (assignment.season?.studentIds) return assignment.season.studentIds.includes(studentId);
      const assignedDirectly = Array.isArray(assignment.studentIds) && assignment.studentIds.includes(studentId);
      const assignedToGroup = Array.isArray(assignment.groupIds) && assignment.groupIds.some((id) => groupIds.has(id));
      return assignedDirectly || assignedToGroup;
    });
  }

  function createHomeworkAssignment(data) {
    const teacher = currentUser();
    if (teacher?.role !== "teacher") throw new Error("Только преподаватель может назначать домашнюю работу");
    const kind = data.kind === "pdf" ? "pdf" : "course";
    const courseSlug = String(data.courseSlug || "").trim();
    const taskIds = cleanTaskIds(data.taskIds || []);
    const groupIds = cleanGroupIds(data.groupIds || []);
    const studentIds = cleanStudentIds(data.studentIds || []);
    const pdf = cleanPdfMetadata(data.pdf);
    const answerPdf = cleanPdfMetadata(data.answerPdf);
    if (kind === "course" && !courseSlug) throw new Error("Выбери курс");
    if (kind === "course" && !taskIds.length) throw new Error("Выбери хотя бы одно задание");
    if (kind === "pdf" && !pdf) throw new Error("Прикрепи PDF-файл");
    if (!groupIds.length && !studentIds.length) throw new Error("Выбери группу или хотя бы одного ученика");
    if (!studentIds.length && !groups().some(group => groupIds.includes(group.id) && cleanStudentIds(group.studentIds).length)) throw new Error("В выбранных группах нет учеников. Сначала добавьте их в группу.");
    const now = new Date().toISOString();
    const assignment = {
      id: `homework-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      title: String(data.title || "Домашняя работа").trim() || "Домашняя работа",
      workType: data.workType === "mock" || (!data.workType && courseSlug === "oge-past-variants") ? "mock" : "homework",
      kind,
      attemptTracking: "assignment-v1",
      courseSlug: kind === "course" ? courseSlug : "",
      groupIds,
      studentIds,
      taskIds: kind === "course" ? taskIds : [],
      pdf: kind === "pdf" ? pdf : null,
      answerPdf: kind === "pdf" ? answerPdf : null,
      dueDate: String(data.dueDate || "").trim(),
      note: String(data.note || "").trim(),
      status: "active",
      submissions: {},
      reviews: {},
      createdBy: teacher.id,
      createdAt: now,
      updatedAt: now
    };
    if (["main", "challenge", "graded", "mock"].includes(data.seasonMode)) {
      if (!window.TochkaSeason) throw new Error("Не удалось загрузить сезон. Обновите страницу.");
      assignment.season = window.TochkaSeason.prepare(assignment, data.seasonMode, groups());
    }
    const assignments = readHomeworkAssignments();
    assignments.push(assignment);
    writeHomeworkAssignments(assignments);
    return assignment;
  }

  function homeworkAttemptsFor(assignment, studentId) {
    if (!assignment) return [];
    const ids = new Set((assignment.taskIds || []).map(String));
    const submittedAt = assignment.submissions?.[studentId]?.submittedAt;
    return attemptsFor(studentId).filter((attempt) => {
      if (attempt.courseSlug !== assignment.courseSlug || !ids.has(String(attempt.taskId))) return false;
      if (attempt.status === "photo_missing") return false;
      if (submittedAt && attempt.timestamp > submittedAt) return false;
      if (attempt.assignmentId) return attempt.assignmentId === assignment.id;
      return assignment.attemptTracking !== "assignment-v1" && attempt.timestamp >= assignment.createdAt;
    });
  }

  function submitHomeworkAssignment(id, data = {}) {
    const student = currentUser();
    if (student?.role !== "student") throw new Error("Только ученик может сдавать домашнюю работу");
    const assignments = readHomeworkAssignments();
    const index = assignments.findIndex((assignment) => assignment.id === id);
    if (index < 0) throw new Error("Домашняя работа не найдена");
    const allowed = homeworkForStudent(student.id).some((assignment) => assignment.id === id);
    if (!allowed) throw new Error("Эта домашняя работа вам не назначена");
    const assignment = { ...assignments[index] };
    if (assignment.status === "archived") throw new Error("Эта работа больше не принимается");
    const priorSubmission = assignment.submissions?.[student.id];
    const legacyEmptyPdf = (assignment.kind === "pdf" || assignment.pdf?.id) && priorSubmission && !priorSubmission.file && !priorSubmission.files?.length;
    if ((priorSubmission && !legacyEmptyPdf) || assignment.reviews?.[student.id]) return assignment;
    if (assignment.season && !window.TochkaSeason) throw new Error("Не удалось загрузить сезон. Обновите страницу.");
    if (assignment.season && window.TochkaSeason.blockedReason(assignment, student.id)) throw new Error(window.TochkaSeason.blockedReason(assignment, student.id));
    const isPdf = assignment.kind === "pdf" || assignment.pdf?.id;
    const files = (Array.isArray(data.files) ? data.files : data.file ? [data.file] : []).map(file => ({
      id: String(file?.id || ""), name: String(file?.name || ""), type: String(file?.type || ""), size: Number(file?.size || 0)
    }));
    if (isPdf && (!files.length || files.length > 10 || files.some(file => !file.id || !file.name || file.size <= 0 || !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(file.type)) || files.reduce((sum, file) => sum + file.size, 0) > 25 * 1024 * 1024)) {
      throw new Error("Прикрепите решение: до 10 PDF или фото общим размером не больше 25 МБ");
    }
    const solutionFile = files[0] || null;
    let automaticMockResult = null;
    if (!isPdf) {
      const attempts = homeworkAttemptsFor(assignment, student.id);
      const completed = new Set(attempts.map(attempt => String(attempt.taskId)));
      if (!(assignment.taskIds || []).length || assignment.taskIds.some(taskId => !completed.has(String(taskId)))) {
        throw new Error("Сначала сохраните ответ к каждому заданию");
      }
      if (assignment.workType === "mock") {
        const latest = new Map();
        attempts.sort((left, right) => new Date(right.timestamp || 0) - new Date(left.timestamp || 0)).forEach(attempt => {
          const taskId = String(attempt.taskId || "");
          if (!latest.has(taskId)) latest.set(taskId, attempt);
        });
        const rows = (assignment.taskIds || []).map(taskId => latest.get(String(taskId)));
        if (rows.every(attempt => attempt && (attempt.correct === true || attempt.correct === false))) {
          automaticMockResult = {
            studentId: student.id,
            points: rows.filter(attempt => attempt.correct === true).length,
            maxPoints: rows.length,
            checkedBy: "automatic",
            automatic: true,
            comment: "Автоматическая проверка пробника"
          };
        }
      }
    }
    const submittedAt = new Date().toISOString();
    const automaticSeasonResult = assignment.season?.mode === "mock" && automaticMockResult ? { version: 1, correct: automaticMockResult.points, total: automaticMockResult.maxPoints, earnedAt: submittedAt } : null;
    const seasonResult = automaticSeasonResult || (assignment.season ? window.TochkaSeason.scoreSubmission(assignment, student.id, homeworkAttemptsFor(assignment, student.id), new Date(submittedAt)) : null);
    assignment.submissions = {
      ...(assignment.submissions || {}),
      [student.id]: { studentId: student.id, submittedAt, file: solutionFile, files, comment: String(data.comment || "").trim(), ...(seasonResult ? { season: seasonResult } : {}) }
    };
    if (seasonResult || automaticMockResult) assignment.reviews = {
      ...(assignment.reviews || {}),
      [student.id]: seasonResult
        ? { studentId: student.id, points: seasonResult.correct, maxPoints: seasonResult.total, checkedAt: submittedAt, checkedBy: "automatic", automatic: true, comment: "Автоматическая проверка" }
        : { ...automaticMockResult, checkedAt: submittedAt }
    };
    assignment.updatedAt = submittedAt;
    assignments[index] = assignment;
    writeHomeworkAssignments(assignments);
    return assignment;
  }

  function updateHomeworkAssignment(id, patch = {}) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    const assignments = readHomeworkAssignments();
    const index = assignments.findIndex((assignment) => assignment.id === id);
    if (index < 0) throw new Error("Домашняя работа не найдена");
    const next = { ...assignments[index] };
    if ((Object.keys(next.submissions || {}).length || Object.keys(next.reviews || {}).length) && ["courseSlug", "taskIds"].some(key => patch[key] !== undefined)) throw new Error("Работа уже сдана. Создайте новое назначение, чтобы сохранить условия и результаты в архиве.");
    if (next.season && ["courseSlug", "taskIds", "dueDate", "studentIds", "groupIds"].some(key => patch[key] !== undefined)) throw new Error("Условия работы сезона закреплены. Для других заданий или сроков создайте новую работу.");
    if (patch.title !== undefined) next.title = String(patch.title || "").trim() || "Домашняя работа";
    if (patch.courseSlug !== undefined) next.courseSlug = String(patch.courseSlug || "").trim();
    if (patch.groupIds !== undefined) next.groupIds = cleanGroupIds(patch.groupIds);
    if (patch.studentIds !== undefined) next.studentIds = cleanStudentIds(patch.studentIds);
    if (patch.taskIds !== undefined) next.taskIds = cleanTaskIds(patch.taskIds);
    if (patch.dueDate !== undefined) next.dueDate = String(patch.dueDate || "").trim();
    if (patch.note !== undefined) next.note = String(patch.note || "").trim();
    if (patch.status !== undefined) next.status = patch.status === "archived" ? "archived" : "active";
    if (next.season && patch.status === "archived" && !next.season.cancelledAt) next.season = { ...next.season, cancelledAt: new Date().toISOString() };
    next.updatedAt = new Date().toISOString();
    assignments[index] = next;
    writeHomeworkAssignments(assignments);
    return next;
  }

  function deleteHomeworkAssignment(id) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    const assignment = readHomeworkAssignments().find(assignment => assignment.id === id);
    if (assignment?.season || Object.keys(assignment?.submissions || {}).length || Object.keys(assignment?.reviews || {}).length) {
      updateHomeworkAssignment(id, { status: "archived" });
      return;
    }
    writeHomeworkAssignments(readHomeworkAssignments().filter((assignment) => assignment.id !== id));
  }

  function reviewHomeworkAssignment(id, studentId, data = {}) {
    const teacher = currentUser();
    if (teacher?.role !== "teacher") throw new Error("Только преподаватель может проверять домашнюю работу");
    const assignments = readHomeworkAssignments();
    const index = assignments.findIndex((assignment) => assignment.id === id);
    if (index < 0) throw new Error("Домашняя работа не найдена");
    const cleanStudentId = cleanStudentIds([studentId])[0];
    if (!cleanStudentId) throw new Error("Ученик не найден");
    const assignment = { ...assignments[index] };
    const defaultMaximum = Math.max(1, assignment.taskIds?.length || 1);
    if (!homeworkForStudent(cleanStudentId).some(item => item.id === id)) throw new Error("Работа не назначена этому ученику");
    const maxPoints = Math.max(1, Math.round(Number(data.maxPoints) || defaultMaximum));
    const points = Math.max(0, Math.min(maxPoints, Math.round(Number(data.points) || 0)));
    const review = {
      studentId: cleanStudentId,
      points,
      maxPoints,
      comment: String(data.comment || "").trim(),
      checkedAt: new Date().toISOString(),
      checkedBy: teacher.id
    };
    if (["graded", "mock"].includes(assignment.season?.mode)) {
      const submission = assignment.submissions?.[cleanStudentId];
      if (!submission) throw new Error("Сначала ученик должен сдать работу");
      assignment.submissions = {
        ...(assignment.submissions || {}),
        [cleanStudentId]: { ...submission, season: { version: 1, correct: points, total: maxPoints, earnedAt: review.checkedAt } }
      };
    }
    assignment.reviews = { ...(assignment.reviews || {}), [cleanStudentId]: review };
    assignment.updatedAt = review.checkedAt;
    assignments[index] = assignment;
    writeHomeworkAssignments(assignments);
    return { assignment, review };
  }

  function createGroup(data) {
    if (currentUser()?.role !== "teacher") throw new Error("Только преподаватель может создавать группы");
    const name = String(data.name || "").trim();
    if (!name) throw new Error("Заполни название группы");
    const group = {
      id: `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      studentIds: cleanStudentIds(data.studentIds || []),
      courseSlugs: Array.from(new Set((Array.isArray(data.courseSlugs) ? data.courseSlugs : [data.courseSlugs]).filter(Boolean).map(String))),
      assignmentNote: String(data.assignmentNote || "").trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const list = readGroups();
    list.push(group);
    writeGroups(list);
    return group;
  }

  function updateGroup(id, patch) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    const list = readGroups();
    const index = list.findIndex((group) => group.id === id);
    if (index < 0) throw new Error("Группа не найдена");
    list[index] = {
      ...list[index],
      ...patch,
      name: patch.name ? String(patch.name).trim() : list[index].name,
      studentIds: patch.studentIds ? cleanStudentIds(patch.studentIds) : (list[index].studentIds || []),
      courseSlugs: patch.courseSlugs ? Array.from(new Set((Array.isArray(patch.courseSlugs) ? patch.courseSlugs : [patch.courseSlugs]).filter(Boolean).map(String))) : (list[index].courseSlugs || []),
      assignmentNote: patch.assignmentNote !== undefined ? String(patch.assignmentNote || "").trim() : (list[index].assignmentNote || ""),
      updatedAt: new Date().toISOString()
    };
    writeGroups(list);
    return list[index];
  }

  function deleteGroup(id) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    writeGroups(readGroups().filter((group) => group.id !== id));
  }

  function updateStudent(id, patch) {
    if (currentUser()?.role !== "teacher" && localStorage.getItem(OWNER_KEY) !== teacherId) throw new Error("Недостаточно прав");
    const users = readUsers();
    const index = users.findIndex((user) => user.id === id && user.role === "student");
    if (index < 0) throw new Error("Ученик не найден");
    if (patch.login && !uniqueLogin(patch.login, id)) throw new Error("Такой логин уже занят");
    users[index] = {
      ...users[index],
      ...patch,
      login: patch.login ? String(patch.login).trim().toLowerCase() : users[index].login,
      courseSlugs: patch.courseSlugs ? Array.from(new Set((Array.isArray(patch.courseSlugs) ? patch.courseSlugs : [patch.courseSlugs]).filter(Boolean).map(String))) : (users[index].courseSlugs || []),
      schedule: patch.schedule ? { ...users[index].schedule, ...patch.schedule } : users[index].schedule
    };
    if (patch.password) users[index].passwordHash = hashPassword(patch.password);
    delete users[index].password;
    writeUsers(users);
    return users[index];
  }

  function deleteStudent(id) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    const users = readUsers()
      .filter((user) => user.id !== id || user.role !== "student")
      .map((user) => user.role === "parent" ? { ...user, studentIds: (user.studentIds || []).filter((studentId) => studentId !== id) } : user);
    writeUsers(users);
  }

  function updateParent(id, patch) {
    if (currentUser()?.role !== "teacher" && localStorage.getItem(OWNER_KEY) !== teacherId) throw new Error("Недостаточно прав");
    const users = readUsers();
    const index = users.findIndex((user) => user.id === id && user.role === "parent");
    if (index < 0) throw new Error("Родитель не найден");
    if (patch.login && !uniqueLogin(patch.login, id)) throw new Error("Такой логин уже занят");
    users[index] = {
      ...users[index],
      ...patch,
      login: patch.login ? String(patch.login).trim().toLowerCase() : users[index].login,
      studentIds: patch.studentIds ? cleanStudentIds(patch.studentIds) : (users[index].studentIds || [])
    };
    if (patch.password) users[index].passwordHash = hashPassword(patch.password);
    delete users[index].password;
    writeUsers(users);
    return users[index];
  }

  function deleteParent(id) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    writeUsers(readUsers().filter((user) => user.id !== id || user.role !== "parent"));
  }

  function impersonate(id, returnUrl) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    const student = readUsers().find((user) => user.id === id && user.role === "student");
    if (!student) throw new Error("Ученик не найден");
    startPreview(student.id, returnUrl);
  }

  function impersonateParent(id) {
    if (currentUser()?.role !== "teacher") throw new Error("Недостаточно прав");
    const parent = readUsers().find((user) => user.id === id && user.role === "parent");
    if (!parent) throw new Error("Родитель не найден");
    startPreview(parent.id);
  }

  function returnToTeacher() {
    if (previewInfo()) { clearPreview(); return true; }
    if (localStorage.getItem(OWNER_KEY) !== teacherId) return false;
    localStorage.setItem(CURRENT_KEY, teacherId);
    localStorage.removeItem(OWNER_KEY);
    return true;
  }

  function mountUserMenu() {
    const header = document.querySelector(".site-header");
    if (!header || document.body.classList.contains("auth-page") || header.querySelector(".account-menu")) return;
    const user = currentUser();
    const ownerMode = localStorage.getItem(OWNER_KEY) === teacherId;
    const menu = document.createElement("div");
    menu.className = "account-menu";
    if (!user) {
      menu.innerHTML = `<a href="${url("login.html")}">Войти</a>${window.TochkaRemote ? "" : `<a class="account-primary" href="${url("login.html#register")}">Регистрация</a>`}`;
    } else if (ownerMode) {
      menu.innerHTML = `<span><small>${user.role === "parent" ? "Просмотр родителя" : "Тестовый режим"}</small><b>${escapeText(user.name)}</b></span><button type="button" data-return-teacher>Вернуться</button>`;
      menu.querySelector("[data-return-teacher]").addEventListener("click", () => { const destination = previewInfo()?.returnUrl || "index.html?tab=teacher"; returnToTeacher(); location.href = url(destination); });
    } else {
      const roleLabel = user.role === "teacher" ? "Преподаватель" : (user.role === "parent" ? "Родитель" : "Ученик");
      const cabinetHref = user.role === "teacher" ? url("index.html?tab=home") : (user.role === "parent" ? url("parent.html") : "");
      menu.innerHTML = `<span><small>${roleLabel}</small><b>${escapeText(user.name)}</b></span>${cabinetHref ? `<a class="account-primary" href="${cabinetHref}">Кабинет</a>` : ""}<button type="button" data-auth-logout>Выйти</button>`;
      menu.querySelector("[data-auth-logout]").addEventListener("click", async () => { await window.TochkaAuth.logout(); location.href = url("login.html"); });
    }
    header.classList.add("has-account");
    header.appendChild(menu);
  }

  function escapeText(value) {
    return String(value || "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
  }

  // Migrate the old shared preview session back to the teacher before starting.
  if (!previewInfo() && realStorage.getItem(OWNER_KEY) === teacherId) {
    const userId = realStorage.getItem(CURRENT_KEY);
    realStorage.setItem(CURRENT_KEY, teacherId);
    realStorage.removeItem(OWNER_KEY);
    if (userId && userId !== teacherId) startPreview(userId);
  }
  if (!window.TochkaRemote) ensureDefaults();
  window.TochkaAuth = {
    storage: localStorage,
    previewInfo,
    resetPreview,
    defaultSchedule: { ...defaultSchedule },
    url,
    todayValue,
    currentUser,
    elapsedWeek,
    accessState,
    canAccess: (slug, user) => accessState(slug, user).allowed,
    progressKey,
    MAX_ANSWER_CHECKS,
    recordAttempt,
    attemptState,
    attemptOutcome,
    attemptsFor,
    recordDiagnostic,
    diagnosticsFor,
    register,
    createStudent,
    createParent,
    login,
    logout,
    students,
    parents,
    childrenForParent,
    parentsForStudent,
    groups,
    groupsForStudent,
    homeworkAssignments,
    homeworkForStudent,
    homeworkAttemptsFor,
    createHomeworkAssignment,
    submitHomeworkAssignment,
    updateHomeworkAssignment,
    deleteHomeworkAssignment,
    reviewHomeworkAssignment,
    createGroup,
    updateGroup,
    deleteGroup,
    updateStudent,
    deleteStudent,
    updateParent,
    deleteParent,
    impersonate,
    impersonateParent,
    isTeacherPreview: () => localStorage.getItem(OWNER_KEY) === teacherId,
    returnToTeacher,
    mountUserMenu
  };
  window.TochkaRemote?.connect(window.TochkaAuth);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountUserMenu);
  else mountUserMenu();
})();
