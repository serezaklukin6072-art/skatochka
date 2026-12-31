(function () {
  const auth = window.TochkaAuth;
  const loginForm = document.querySelector("#loginForm");
  const registerForm = document.querySelector("#registerForm");
  const loginMessage = document.querySelector("#loginMessage");
  const registerMessage = document.querySelector("#registerMessage");
  const currentBox = document.querySelector("#authCurrent");
  registerForm.elements.startDate.value = auth.todayValue();

  function homeFor(user) {
    if (user.role === "teacher") return "index.html?tab=home";
    if (user.role === "parent") return "parent.html";
    return "index.html";
  }

  function roleText(user) {
    if (user.role === "teacher") return "Преподаватель · полный доступ";
    if (user.role === "parent") return "Родитель · результаты ребёнка";
    return `Ученик · ${auth.elapsedWeek(user) + 1}-я неделя`;
  }

  function showCurrent() {
    const user = auth.currentUser();
    currentBox.hidden = !user;
    if (!user) return;
    currentBox.innerHTML = `<div><span>СЕЙЧАС ВЫ ВОШЛИ КАК</span><b></b><small>${roleText(user)}</small></div><a class="button button-primary" href="${homeFor(user)}">Продолжить <span>→</span></a><button type="button" data-logout>Выйти</button>`;
    currentBox.querySelector("b").textContent = user.name;
    currentBox.querySelector("[data-logout]").addEventListener("click", async () => { await auth.logout(); showCurrent(); });
  }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginMessage.textContent = "";
    try {
      const data = new FormData(loginForm);
      const user = await auth.login(data.get("login"), data.get("password"));
      location.href = homeFor(user);
    } catch (error) {
      loginMessage.textContent = error.message;
    }
  });

  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    registerMessage.textContent = "";
    try {
      const data = new FormData(registerForm);
      await auth.register({ name: data.get("name"), login: data.get("login"), password: data.get("password"), startDate: data.get("startDate") });
      location.href = "index.html";
    } catch (error) {
      registerMessage.textContent = error.message;
    }
  });

  showCurrent();
})();
