(function () {
  const initial = window.__TOCHKA_BOOTSTRAP__;
  if (!initial) return;
  let snapshot = initial;
  let queue = Promise.resolve(), pending = 0;
  const shared = new Set(["tochka-users-v1", "tochka-current-user-v1", "tochka-groups-v1", "tochka-homework-assignments-v1", "tochka-attempts-v1", "tochka-diagnostics-v1", "tochka-schedule-events-v1", "tochka-seasons-v1", "tochka-season-names-v1", "tochka-multiplication-results-v1", "tochka-custom-tasks", "tochka-student-payments-v1"]);
  const isShared = key => shared.has(key) || /^tochka-course-(student|teacher|parent)-/.test(key) || /^tochka-progress-profile-(student|teacher|parent)-/.test(key);
  const localKey = key => "tochka-server-ui:" + key;
  function apply(value) {
    if (!value) return;
    snapshot = value;
  }
  async function request(url, data) {
    let response;
    try { response = await fetch(url, { method: data === undefined ? "GET" : "POST", credentials: "same-origin", headers: data === undefined ? {} : { "Content-Type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data), cache: "no-store" }); }
    catch (_) { throw new Error("Нет связи с сервером. Ответ не отправлен. Проверьте подключение и повторите."); }
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || "Не удалось сохранить данные");
    return value;
  }
  function call(url, data) {
    pending++;
    const job = queue.then(async () => {
      const value = await request(url, data);
      apply(value.snapshot);
      return value.result;
    });
    queue = job.catch(() => {}).finally(() => { pending--; });
    return job;
  }
  const storage = {
    getItem(key) { return isShared(key) ? snapshot.storage[key] ?? null : window.localStorage.getItem(localKey(key)); },
    setItem(key, value) {
      if (!isShared(key)) return window.localStorage.setItem(localKey(key), value);
      if (key === "tochka-season-names-v1") { snapshot.storage[key] = String(value); return; }
      if (key === "tochka-current-user-v1") return;
      snapshot.storage[key] = String(value);
      call("/api/storage", { key, value: String(value) }).catch(error => {
        window.TochkaTeacherWorkspace?.notify(error.message);
        window.dispatchEvent(new CustomEvent("tochka:save-error", { detail: error.message }));
      });
    },
    removeItem(key) { if (!isShared(key)) window.localStorage.removeItem(localKey(key)); },
    key(index) { return [...Object.keys(snapshot.storage), ...Object.keys(window.localStorage).filter(key => key.startsWith("tochka-server-ui:")).map(key => key.slice(17))][index] ?? null; },
    get length() { return Object.keys(snapshot.storage).length + Object.keys(window.localStorage).filter(key => key.startsWith("tochka-server-ui:")).length; }
  };
  function connect(auth) {
    for (const method of ["createStudent", "createParent", "updateStudent", "updateParent", "deleteStudent", "deleteParent", "createGroup", "updateGroup", "deleteGroup", "createHomeworkAssignment", "updateHomeworkAssignment", "deleteHomeworkAssignment", "reviewHomeworkAssignment", "recordAttempt", "recordDiagnostic", "submitHomeworkAssignment"]) {
      const local = auth[method];
      auth[method] = (...args) => auth.previewInfo() ? local(...args) : call("/api/rpc", { method, args });
    }
    auth.login = async (login, password) => {
      if (auth.previewInfo()) auth.returnToTeacher();
      return call("/api/login", { login, password });
    };
    const localLogout = auth.logout;
    auth.logout = () => auth.previewInfo() ? localLogout() : call("/api/logout", {});
    auth.register = () => { throw new Error("Аккаунт выдаёт преподаватель"); };
  }
  function connectSeason(season, auth) {
    for (const method of ["savePrizes", "saveNickname"]) {
      const local = season[method];
      season[method] = (...args) => auth.previewInfo() ? local(...args) : call("/api/rpc", { method, args });
    }
    const model = season.model;
    season.model = (month, group) => !auth.previewInfo() && snapshot.user?.role !== "teacher" && snapshot.seasons?.[month || season.monthKey()]
      ? snapshot.seasons[month || season.monthKey()] : model(month, group);
  }
  async function refresh() {
    if (pending || document.hidden) return;
    try {
      const value = await request("/api/state");
      if (snapshot.user?.id !== value.user?.id) { location.reload(); return; }
      const changed = JSON.stringify(value.storage) !== JSON.stringify(snapshot.storage);
      apply(value);
      if (changed) window.dispatchEvent(new Event("tochka:remote-update"));
    } catch (_) {}
  }
  window.TochkaRemote = { storage, connect, connectSeason, call, request, refresh, flush: () => queue, get snapshot() { return snapshot; } };
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  setInterval(refresh, 8000);
  window.addEventListener("beforeunload", event => { if (pending) { event.preventDefault(); event.returnValue = ""; } });
  document.addEventListener("DOMContentLoaded", () => {
    const register = document.querySelector("#registerForm");
    if (register) register.hidden = true;
    if (!snapshot.setupRequired) return;
    const token = new URLSearchParams(location.search).get("setup");
    const login = document.querySelector("#loginForm");
    if (!login) return;
    login.hidden = true;
    const form = document.createElement("form");
    form.id = "serverSetupForm";
    form.className = "auth-card";
    const t = window.SkatochkaLocale.t;
    form.innerHTML = token
      ? '<h2></h2><label><span></span><input name="name" required></label><label><span></span><input name="login" value="teacher" autocomplete="username" required></label><label><span></span><input name="password" type="password" minlength="8" autocomplete="new-password" required></label><button class="button button-primary" type="submit"></button><p role="status"></p>'
      : '<p></p>';
    if (token) {
      form.querySelector("h2").textContent = t("settings");
      ["name", "login", "password"].forEach((key, index) => { form.querySelectorAll("label span")[index].textContent = t(key); });
      form.querySelector("button").textContent = t("create");
    } else {
      form.querySelector("p").textContent = t("setupNote");
    }
    login.after(form);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        await call("/api/setup", { token, ...Object.fromEntries(new FormData(form)) });
        location.href = "/index.html?tab=home";
      } catch (error) { form.querySelector("p").textContent = error.message; button.disabled = false; }
    });
  });
})();
