(() => {
  const config = window.__SKATOCHKA_CONFIG__ || { name: "Skatochka", timeZone: "UTC" };
  const messages = {
    ru: {
      language: "Язык", signIn: "Войти", login: "Логин", password: "Пароль",
      heading: "Вход в кабинет", summary: "Домашние задания, результаты и расписание занятий.",
      accountNote: "Аккаунт выдаёт преподаватель.", demo: "Демонстрационные аккаунты",
      teacher: "Преподаватель", learner: "Ученик", home: "Главная", homework: "Домашние задания",
      season: "Сезон", multiplication: "Умножение", tasks: "Курсы", schedule: "Расписание",
      progress: "Прогресс", profile: "Профиль", parents: "Родители", statistics: "Статистика", students: "Ученики",
      settings: "Настройка кабинета преподавателя", setupNote: "Преподаватель ещё не настроил кабинет.",
      name: "Имя", create: "Создать кабинет"
    },
    en: {
      language: "Language", signIn: "Sign in", login: "Username", password: "Password",
      heading: "Sign in to your workspace", summary: "Assignments, results and lesson schedules.",
      accountNote: "Your teacher provides your account.", demo: "Demo accounts",
      teacher: "Teacher", learner: "Student", home: "Home", homework: "Assignments",
      season: "Season", multiplication: "Times tables", tasks: "Courses", schedule: "Schedule",
      progress: "Progress", profile: "Profile", parents: "Parents", statistics: "Statistics", students: "Students",
      settings: "Set up your teaching workspace", setupNote: "The owner has yet to set up this workspace.",
      name: "Name", create: "Create workspace"
    }
  };
  const supported = Object.keys(messages);
  const saved = localStorage.getItem("skatochka-language");
  const language = supported.includes(saved) ? saved : "ru";
  const t = key => messages[language][key] || messages.ru[key] || key;
  document.documentElement.lang = language;
  window.SkatochkaLocale = { language, t };

  document.addEventListener("DOMContentLoaded", () => {
    document.title = config.name;
    document.querySelectorAll("[data-i18n]").forEach(element => { element.textContent = t(element.dataset.i18n); });
    document.querySelectorAll("[data-platform-name]").forEach(element => { element.textContent = config.name; });
    document.querySelectorAll(".student-menu [data-student-tab]").forEach(element => {
      const label = t(element.dataset.studentTab === "teacher" ? "students" : element.dataset.studentTab);
      const textNode = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      if (textNode) textNode.textContent = label;
    });
    const mount = document.querySelector("[data-language-picker]");
    if (!mount) return;
    const picker = document.createElement("select");
    picker.setAttribute("aria-label", t("language"));
    for (const code of supported) {
      const label = new Intl.DisplayNames([code], { type: "language" }).of(code);
      const option = new Option(label, code, false, language === code);
      option.lang = code;
      picker.add(option);
    }
    picker.addEventListener("change", () => {
      localStorage.setItem("skatochka-language", picker.value);
      location.reload();
    });
    mount.append(picker);
    if (config.demo) {
      const demo = document.querySelector("[data-demo-accounts]");
      if (demo) demo.hidden = false;
    }
  });
})();
