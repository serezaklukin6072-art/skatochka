(function () {
  const auth = window.TochkaAuth;
  const courses = window.OGE_COURSES || [];
  const PAYMENTS_KEY = "tochka-student-payments-v1";
  const $ = (selector) => document.querySelector(selector);
  const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  let api;
  let mode = "students";
  let query = "";
  let groupFilter = "";
  let focusBeforeDialog;
  const moneyFormat = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 2 });

  function paintIcons() { window.lucide?.createIcons(); }
  function date(value) {
    return value ? new Date(value.length === 10 ? `${value}T00:00:00` : value).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : "Без срока";
  }
  function studentGroups(id) { return auth.groupsForStudent(id).map(group => group.name).join(", "); }
  function assignmentsFor(id) { return auth.homeworkForStudent(id).filter(item => item.status !== "archived"); }
  function status(assignment, id) {
    const state = api.submission(assignment, id);
    if (state.review) return { label: `${state.review.points}/${state.review.maxPoints} баллов`, tone: "good", state };
    if (state.ready) return { label: "На проверке", tone: "waiting", state };
    if (assignment.dueDate && assignment.dueDate < auth.todayValue()) return { label: "Просрочено", tone: "late", state };
    return { label: state.progress.completed ? "В работе" : "Не начато", tone: "neutral", state };
  }
  function metrics(id) {
    const items = assignmentsFor(id);
    const states = items.map(item => status(item, id));
    return {
      active: states.filter(item => !item.state.ready && !item.state.review).length,
      waiting: states.filter(item => item.state.ready && !item.state.review).length,
      last: items.filter(item => item.reviews?.[id]).sort((a, b) => new Date(b.reviews[id].checkedAt) - new Date(a.reviews[id].checkedAt))[0]?.reviews[id]
    };
  }
  function payments() {
    try {
      const value = JSON.parse(auth.storage.getItem(PAYMENTS_KEY) || "[]");
      return Array.isArray(value) ? value : [];
    } catch (_) { return []; }
  }
  function currentMonth() { return auth.todayValue().slice(0, 7); }
  function money(kopecks) { return moneyFormat.format((Number(kopecks) || 0) / 100); }
  function fullDate(value) {
    return value ? new Date(`${value}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" }) : "Дата не указана";
  }
  function month(value) {
    if (!/^\d{4}-\d{2}$/.test(String(value || ""))) return "Месяц не указан";
    const label = new Date(`${value}-01T12:00:00`).toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    return label[0].toUpperCase() + label.slice(1);
  }
  function monthEnd(period) {
    if (!/^\d{4}-\d{2}$/.test(String(period || ""))) return "";
    const [year, value] = period.split("-").map(Number);
    const day = new Date(year, value, 0).getDate();
    return `${period}-${String(day).padStart(2, "0")}`;
  }
  function subscriptionRange(item) {
    return { from: item.validFrom || (item.period ? `${item.period}-01` : ""), until: item.validUntil || monthEnd(item.period) };
  }
  function subscriptionStatus(item) {
    const { from, until } = subscriptionRange(item);
    const today = auth.todayValue();
    return { from, until, active: Boolean(from && until && from <= today && today <= until), future: Boolean(from && today < from), label: from && until ? `${fullDate(from)} – ${fullDate(until)}` : "Срок не указан" };
  }
  function paymentSummary(studentId) {
    const rows = payments().filter(item => item.studentId === studentId);
    const packages = rows.filter(item => item.type === "lessons");
    const subscriptions = rows.filter(item => item.type === "monthly");
    const upcoming = subscriptions.filter(item => subscriptionStatus(item).future).sort((a, b) => subscriptionStatus(a).from.localeCompare(subscriptionStatus(b).from))[0];
    const latest = subscriptions.slice().sort((a, b) => subscriptionStatus(b).until.localeCompare(subscriptionStatus(a).until))[0];
    return {
      rows,
      total: rows.reduce((sum, item) => sum + item.amountKopecks, 0),
      lessons: packages.reduce((sum, item) => sum + item.lessons, 0),
      used: packages.reduce((sum, item) => sum + item.usedLessons, 0),
      remaining: packages.reduce((sum, item) => sum + Math.max(0, item.lessons - item.usedLessons), 0),
      subscription: subscriptions.find(item => subscriptionStatus(item).active),
      upcoming,
      latest
    };
  }
  async function writePayments(rows) {
    const value = JSON.stringify(rows);
    if (window.TochkaRemote && !auth.previewInfo()) await window.TochkaRemote.call("/api/storage", { key: PAYMENTS_KEY, value, expected: auth.storage.getItem(PAYMENTS_KEY) });
    else auth.storage.setItem(PAYMENTS_KEY, value);
  }
  function paymentStatus(summary) {
    if (summary.subscription) return `<b class="teacher-payment-state is-active">Абонемент действует</b><small>${html(subscriptionStatus(summary.subscription).label)}</small>`;
    if (summary.upcoming) return `<b class="teacher-payment-state is-credit">Абонемент начнётся ${html(fullDate(subscriptionStatus(summary.upcoming).from))}</b><small>${html(subscriptionStatus(summary.upcoming).label)}</small>`;
    if (summary.remaining) return `<b class="teacher-payment-state is-credit">Осталось ${summary.remaining} ${summary.remaining === 1 ? "занятие" : summary.remaining < 5 ? "занятия" : "занятий"}</b><small>Оплачено всего: ${html(money(summary.total))}</small>`;
    if (summary.latest) return `<b class="teacher-payment-state is-empty">Абонемент закончился</b><small>Действовал до ${html(fullDate(subscriptionStatus(summary.latest).until))}</small>`;
    return `<b class="teacher-payment-state ${summary.rows.length ? "is-empty" : ""}">${summary.rows.length ? "Занятия закончились" : "Оплат пока нет"}</b>${summary.rows.length ? `<small>Оплачено всего: ${html(money(summary.total))}</small>` : ""}`;
  }

  function closeDialog(restore = true) {
    const dialog = $("#teacherDialog");
    dialog?.close();
    dialog?.remove();
    if (restore && focusBeforeDialog?.isConnected) focusBeforeDialog.focus();
  }
  function dialog(title, body) {
    if (!$("#teacherDialog")) focusBeforeDialog = document.activeElement;
    closeDialog(false);
    const node = document.createElement("dialog");
    node.id = "teacherDialog";
    node.className = "teacher-dialog";
    node.innerHTML = `<header><h2 id="teacherDialogTitle">${html(title)}</h2><button type="button" class="teacher-icon-button" data-teacher-close aria-label="Закрыть" title="Закрыть">${icon("x")}</button></header>${body}`;
    node.setAttribute("aria-labelledby", "teacherDialogTitle");
    document.body.appendChild(node);
    node.addEventListener("cancel", event => { event.preventDefault(); closeDialog(); });
    node.addEventListener("click", event => { if (event.target === node) { const r = node.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeDialog(); } });
    paintIcons();
    node.showModal();
  }
  function notify(message) {
    $("#teacherNotice")?.remove();
    const node = document.createElement("div");
    node.id = "teacherNotice";
    node.className = "teacher-notice";
    node.setAttribute("role", "status");
    node.textContent = message;
    $(".student-topbar").after(node);
    setTimeout(() => node.remove(), 6000);
  }
  function field(label, name, value = "", attrs = "") {
    return `<label class="teacher-field"><span>${html(label)}</span><input name="${name}" value="${html(value)}" ${attrs}></label>`;
  }
  function checks(name, items, selected = []) {
    return items.map(item => `<label class="teacher-check"><input type="checkbox" name="${name}" value="${html(item.id || item.slug)}" ${selected.includes(item.id || item.slug) ? "checked" : ""}><span>${html(item.name || item.title)}</span></label>`).join("");
  }
  function courseChecks(name, selected = []) {
    const values = new Set((selected || []).map(String));
    return courses.map(course => `<label class="teacher-check"><input type="checkbox" name="${name}" value="${html(course.slug)}" ${values.has(String(course.slug)) || values.has(String(course.id)) ? "checked" : ""}><span>${html(course.title)}</span></label>`).join("");
  }
  function formFooter(label = "Сохранить") {
    return `<p class="teacher-form-error" role="alert"></p><footer><button type="button" class="student-secondary" data-teacher-close>Отмена</button><button class="student-primary" type="submit">${label}</button></footer>`;
  }

  function showStudentForm(id = "") {
    const student = auth.students().find(item => item.id === id);
    if (id && !student) return;
    const open = Boolean(student?.fullAccess);
    const inheritedValues = new Set(auth.groupsForStudent(id).flatMap(group => group.courseSlugs || []).map(String));
    const inheritedCourses = new Set(courses.filter(course => inheritedValues.has(String(course.slug)) || inheritedValues.has(String(course.id))).map(course => course.slug));
    dialog(student ? "Редактировать ученика" : "Новый ученик", `
      <form data-teacher-form="student" data-id="${html(id)}">
        <div class="teacher-form-grid">
          ${field("Имя и фамилия", "name", student?.name, 'required maxlength="100" autocomplete="off"')}
          ${field("Класс", "className", student?.className || "9 класс", 'maxlength="60"')}
          ${field("Логин", "login", student?.login, 'required maxlength="80" autocomplete="off" autocapitalize="none" spellcheck="false"')}
          ${field(student ? "Новый пароль (необязательно)" : "Пароль", "password", "", `type="password" minlength="${window.TochkaRemote ? 8 : 4}" autocomplete="new-password" ${student ? "" : "required"}`)}
        </div>
        <fieldset><legend>Группы</legend><div class="teacher-check-list">${auth.groups().length ? checks("groupId", auth.groups(), auth.groupsForStudent(id).map(group => group.id)) : '<span class="teacher-muted">Групп пока нет</span>'}</div></fieldset>
        <fieldset><legend>Доступ к курсам</legend>
          <label class="teacher-check"><input type="checkbox" name="fullAccess" ${open ? "checked" : ""}><span>Все курсы открыты</span></label>
          <div data-teacher-course-schedule ${open ? "hidden" : ""}>
            <p class="teacher-muted">Выберите личные курсы ученика. Курсы группы подключаются автоматически.</p>
            <div class="teacher-check-list">${courses.map(course => `<label class="teacher-check"><input type="checkbox" name="courseSlug" value="${html(course.slug)}" ${(student?.courseSlugs || []).includes(course.slug) ? "checked" : ""}><span>${html(course.title)}${inheritedCourses.has(course.slug) ? " · уже есть у группы" : ""}</span></label>`).join("")}</div>
            ${field("Начало обучения", "startDate", student?.startDate || auth.todayValue(), 'type="date" required')}
          </div>
        </fieldset>${formFooter(student ? "Сохранить" : "Создать ученика")}
      </form>`);
  }

  function showGroupForm(id = "") {
    const group = auth.groups().find(item => item.id === id);
    if (id && !group) return;
    dialog(group ? "Редактировать группу" : "Новая группа", `<form data-teacher-form="group" data-id="${html(id)}">
      ${field("Название", "name", group?.name, 'required maxlength="100"')}
      <fieldset><legend>Ученики</legend><div class="teacher-check-list">${auth.students().length ? checks("studentId", auth.students(), group?.studentIds) : '<span class="teacher-muted">Ученики ещё не добавлены</span>'}</div></fieldset>
      <fieldset><legend>Курсы группы</legend><div class="teacher-check-list">${courseChecks("courseSlug", group?.courseSlugs)}</div></fieldset>
      ${formFooter(group ? "Сохранить" : "Создать группу")}</form>`);
  }

  function showParentForm(id = "", studentId = "") {
    const parent = auth.parents().find(item => item.id === id);
    dialog(parent ? "Редактировать родителя" : "Новый родитель", `<form data-teacher-form="parent" data-id="${html(id)}">
      ${field("Имя", "name", parent?.name, 'required maxlength="100"')}
      <div class="teacher-form-grid">${field("Логин", "login", parent?.login, 'required autocomplete="off"')}${field(parent ? "Новый пароль (необязательно)" : "Пароль", "password", "", `type="password" minlength="${window.TochkaRemote ? 8 : 4}" autocomplete="new-password" ${parent ? "" : "required"}`)}</div>
      <fieldset><legend>Дети</legend><div class="teacher-check-list">${checks("studentId", auth.students(), parent?.studentIds || [studentId])}</div></fieldset>
      ${formFooter(parent ? "Сохранить" : "Создать аккаунт")}</form>`);
  }

  function showPaymentForm(studentId = "", paymentId = "", returnToStudent = false) {
    const existing = payments().find(item => item.id === paymentId);
    const selectedId = existing?.studentId || studentId;
    const student = auth.students().find(item => item.id === selectedId);
    if (selectedId && !student) return;
    const type = existing?.type || "lessons";
    const existingRange = existing ? subscriptionRange(existing) : { from: auth.todayValue(), until: monthEnd(currentMonth()) };
    const studentField = student
      ? `<input type="hidden" name="studentId" value="${html(student.id)}"><p class="teacher-payment-person"><span>Ученик</span><b>${html(student.name)}</b></p>`
      : `<label class="teacher-field"><span>Ученик</span><select name="studentId" required><option value="">Выберите ученика</option>${auth.students().map(item => `<option value="${html(item.id)}">${html(item.name)}</option>`).join("")}</select></label>`;
    dialog(existing ? "Редактировать оплату" : "Записать оплату", `<form data-teacher-form="payment" data-id="${html(paymentId)}" data-return-student="${returnToStudent ? html(selectedId) : ""}">
      ${studentField}
      <fieldset class="teacher-payment-kind"><legend>Тип оплаты</legend><div>
        <label><input type="radio" name="type" value="lessons" ${type === "lessons" ? "checked" : ""}><span>${icon("tickets")} За занятия</span></label>
        <label><input type="radio" name="type" value="monthly" ${type === "monthly" ? "checked" : ""}><span>${icon("calendar-check")} Абонемент на месяц</span></label>
      </div></fieldset>
      <div class="teacher-form-grid teacher-payment-fields">
        ${field("Сумма, ₽", "amount", existing ? (existing.amountKopecks / 100).toFixed(existing.amountKopecks % 100 ? 2 : 0) : "", 'type="text" inputmode="decimal" required placeholder="5000"')}
        ${field("Дата оплаты", "paidAt", existing?.paidAt || auth.todayValue(), 'type="date" required')}
        <div data-payment-lessons ${type === "monthly" ? "hidden" : ""}>${field("Оплачено занятий", "lessons", existing?.lessons || 8, `type="number" min="1" max="500" required ${type === "monthly" ? "disabled" : ""}`)}</div>
        <div class="teacher-payment-period-fields" data-payment-month ${type === "lessons" ? "hidden" : ""}>${field("Действует с", "validFrom", existingRange.from, `type="date" required ${type === "lessons" ? "disabled" : ""}`)}${field("Действует до", "validUntil", existingRange.until, `type="date" required ${type === "lessons" ? "disabled" : ""}`)}</div>
      </div>
      <label class="teacher-field teacher-payment-note"><span>Комментарий (необязательно)</span><textarea name="note" maxlength="500" rows="3" placeholder="Например, переводом">${html(existing?.note || "")}</textarea></label>
      ${formFooter(existing ? "Сохранить" : "Добавить оплату")}</form>`);
  }

  function paymentHistory(studentId) {
    const rows = paymentSummary(studentId).rows.slice().sort((a, b) => b.paidAt.localeCompare(a.paidAt) || String(b.createdAt).localeCompare(String(a.createdAt)));
    if (!rows.length) return '<p class="teacher-muted">Оплат пока нет</p>';
    return `<div class="teacher-payment-history">${rows.map(item => {
      const remaining = item.type === "lessons" ? item.lessons - item.usedLessons : 0;
      return `<article class="teacher-payment-row">
        <div class="teacher-payment-description"><b>${item.type === "monthly" ? "Абонемент" : `Пакет · ${item.lessons} занятий`}</b><small>${item.type === "monthly" ? `${html(subscriptionStatus(item).label)} · ` : ""}${date(item.paidAt)}${item.note ? ` · ${html(item.note)}` : ""}</small></div>
        <strong>${html(money(item.amountKopecks))}</strong>
        ${item.type === "lessons" ? `<div class="teacher-payment-usage"><span>Использовано ${item.usedLessons} из ${item.lessons}</span><div><button type="button" class="teacher-icon-button" data-payment-use="${html(item.id)}" data-delta="-1" data-student="${html(studentId)}" ${item.usedLessons === 0 ? "disabled" : ""} aria-label="Вернуть одно занятие" title="Вернуть занятие">${icon("minus")}</button><b>${remaining} осталось</b><button type="button" class="teacher-icon-button" data-payment-use="${html(item.id)}" data-delta="1" data-student="${html(studentId)}" ${remaining === 0 ? "disabled" : ""} aria-label="Отметить занятие использованным" title="Списать занятие">${icon("plus")}</button></div></div>` : (() => { const state = subscriptionStatus(item); return `<span class="teacher-payment-period ${state.active ? "is-active" : state.future ? "is-future" : "is-expired"}">${state.active ? "Действует сейчас" : state.future ? "Ещё не начался" : "Срок закончился"}</span>`; })()}
        <div class="teacher-payment-actions"><button type="button" class="teacher-icon-button" data-payment-edit="${html(item.id)}" data-payment-return-student="${html(studentId)}" aria-label="Редактировать оплату" title="Редактировать">${icon("pencil")}</button><button type="button" class="teacher-icon-button is-danger" data-payment-delete="${html(item.id)}" data-student="${html(studentId)}" aria-label="Удалить оплату" title="Удалить">${icon("trash-2")}</button></div>
      </article>`;
    }).join("")}</div>`;
  }

  function renderPaymentsOverview(students) {
    const rows = payments();
    const received = rows.filter(item => item.paidAt?.startsWith(currentMonth())).reduce((sum, item) => sum + item.amountKopecks, 0);
    const subscriptions = new Set(rows.filter(item => item.type === "monthly" && subscriptionStatus(item).active).map(item => item.studentId)).size;
    const remaining = students.reduce((sum, student) => sum + paymentSummary(student.id).remaining, 0);
    return `<section class="teacher-payments-overview">
      <div class="teacher-payment-metrics"><div><span>Получено в этом месяце</span><b>${html(money(received))}</b></div><div><span>Активных абонементов</span><b>${subscriptions}</b></div><div><span>Оплаченных занятий осталось</span><b>${remaining}</b></div></div>
      ${students.length ? `<div class="teacher-payment-table"><div class="teacher-payment-heading"><span>Ученик</span><span>Оплачено всего</span><span>Текущий статус</span><span>Остаток</span><span></span></div>${students.map(student => {
        const summary = paymentSummary(student.id);
        const state = summary.subscription ? `<b class="teacher-payment-state is-active">Абонемент действует</b><small>${html(subscriptionStatus(summary.subscription).label)}</small>` : summary.upcoming ? `<b class="teacher-payment-state is-credit">Абонемент скоро начнётся</b><small>${html(subscriptionStatus(summary.upcoming).label)}</small>` : summary.remaining ? `<b class="teacher-payment-state is-credit">Пакет занятий</b><small>${summary.lessons} оплачено · ${summary.used} использовано</small>` : summary.latest ? `<b class="teacher-payment-state is-empty">Абонемент закончился</b><small>До ${html(fullDate(subscriptionStatus(summary.latest).until))}</small>` : `<span class="teacher-payment-state ${summary.rows.length ? "is-empty" : ""}">${summary.rows.length ? "Нет активной оплаты" : "Нет оплат"}</span>`;
        return `<div class="teacher-payment-student"><button class="teacher-student-name" data-teacher-student="${html(student.id)}"><span class="teacher-initial">${html(student.name.trim()[0] || "?")}</span><span><b>${html(student.name)}</b><small>${html(studentGroups(student.id) || student.className)}</small></span></button><strong>${html(money(summary.total))}</strong><span>${state}</span><b class="teacher-payment-balance">${summary.remaining} занятий</b><button type="button" class="student-secondary" data-payment-new="${html(student.id)}">${icon("badge-russian-ruble")} Записать</button></div>`;
      }).join("")}</div>` : '<div class="teacher-empty"><h3>Сначала добавьте ученика</h3><button class="student-primary" data-teacher-new-student>Добавить ученика</button></div>'}
    </section>`;
  }

  async function savePayment(form, data) {
    const studentId = String(data.get("studentId") || "");
    if (!auth.students().some(student => student.id === studentId)) throw new Error("Выберите ученика");
    const amount = Number(String(data.get("amount") || "").replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) throw new Error("Укажите сумму от 1 до 1 000 000 рублей");
    const type = data.get("type") === "monthly" ? "monthly" : "lessons";
    const all = payments();
    const existing = all.find(item => item.id === form.dataset.id);
    const lessons = type === "lessons" ? Number(data.get("lessons")) : 0;
    if (type === "lessons" && (!Number.isInteger(lessons) || lessons < 1 || lessons > 500)) throw new Error("Укажите количество занятий от 1 до 500");
    if (existing?.type === "lessons" && type === "lessons" && existing.usedLessons > lessons) throw new Error(`Уже использовано ${existing.usedLessons} занятий. Сначала верните лишние занятия.`);
    const validFrom = type === "monthly" ? String(data.get("validFrom") || "") : "";
    const validUntil = type === "monthly" ? String(data.get("validUntil") || "") : "";
    if (type === "monthly" && (!validFrom || !validUntil || validUntil < validFrom)) throw new Error("Дата окончания абонемента должна быть не раньше даты начала");
    const now = new Date().toISOString();
    const item = {
      id: existing?.id || `payment-${crypto.randomUUID()}`,
      studentId,
      type,
      amountKopecks: Math.round(amount * 100),
      paidAt: String(data.get("paidAt") || ""),
      lessons,
      usedLessons: type === "lessons" ? existing?.type === "lessons" ? existing.usedLessons : 0 : 0,
      period: "",
      validFrom,
      validUntil,
      note: String(data.get("note") || "").trim(),
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };
    await writePayments(existing ? all.map(row => row.id === item.id ? item : row) : [item, ...all]);
    const returnId = form.dataset.returnStudent;
    closeDialog(false);
    render();
    notify(existing ? "Оплата обновлена" : "Оплата добавлена");
    if (returnId) showStudent(returnId);
  }

  async function changePaymentUsage(id, delta, studentId) {
    const all = payments();
    const item = all.find(row => row.id === id && row.type === "lessons");
    if (!item) return;
    const usedLessons = Math.max(0, Math.min(item.lessons, item.usedLessons + delta));
    if (usedLessons === item.usedLessons) return;
    await writePayments(all.map(row => row.id === id ? { ...row, usedLessons, updatedAt: new Date().toISOString() } : row));
    closeDialog(false);
    render();
    showStudent(studentId);
  }

  async function deletePayment(id, studentId) {
    const item = payments().find(row => row.id === id);
    if (!item || !confirm(`Удалить запись об оплате ${money(item.amountKopecks)}?`)) return;
    await writePayments(payments().filter(row => row.id !== id));
    closeDialog(false);
    render();
    notify("Оплата удалена");
    showStudent(studentId);
  }

  function showStudent(id) {
    const student = auth.students().find(item => item.id === id);
    if (!student) return;
    const items = assignmentsFor(id);
    const summary = metrics(id);
    const diagnostic = auth.diagnosticsFor(id)[0];
    const attempts = auth.attemptsFor(id);
    const attemptAssignments = new Map(auth.homeworkAssignments().map(item => [String(item.id), item]));
    const linkedParents = auth.parentsForStudent(id);
    const finances = paymentSummary(id);
    dialog(student.name, `
      <div class="teacher-detail-meta"><span>${html(student.className)}${studentGroups(id) ? ` · ${html(studentGroups(id))}` : ""}</span><span>Логин: <b>${html(student.login)}</b></span></div>
      <div class="teacher-action-row">
        <button class="student-primary" data-teacher-assign-student="${html(id)}">${icon("clipboard-plus")} Выдать ДЗ</button>
        <button class="student-secondary" data-teacher-lesson="${html(id)}">${icon("calendar-plus")} Занятие</button>
        <button class="student-secondary" data-payment-new="${html(id)}" data-payment-return-student="${html(id)}">${icon("badge-russian-ruble")} Оплата</button>
        <button class="teacher-icon-button" data-teacher-edit-student="${html(id)}" aria-label="Редактировать ученика" title="Редактировать ученика">${icon("pencil")}</button>
      </div>
      <div class="teacher-detail-metrics"><div><b>${summary.active}</b><span>ДЗ в работе</span></div><div><b>${summary.waiting}</b><span>На проверке</span></div><div><b>${summary.last ? `${summary.last.points}/${summary.last.maxPoints}` : "Нет оценки"}</b><span>Последнее ДЗ</span></div></div>
      <section class="teacher-detail-section teacher-payment-section"><header><div><h3>Оплаты</h3><p>${paymentStatus(finances)}</p></div><button type="button" class="teacher-link" data-payment-new="${html(id)}" data-payment-return-student="${html(id)}">${icon("plus")} Добавить оплату</button></header>
        <div class="teacher-payment-detail-metrics"><div><span>Оплачено всего</span><b>${html(money(finances.total))}</b></div><div><span>Занятий осталось</span><b>${finances.remaining}</b></div><div><span>Абонемент</span><b>${finances.subscription ? `До ${html(fullDate(subscriptionStatus(finances.subscription).until))}` : finances.upcoming ? `С ${html(fullDate(subscriptionStatus(finances.upcoming).from))}` : finances.latest ? `Закончился ${html(fullDate(subscriptionStatus(finances.latest).until))}` : "Нет"}</b></div></div>
        ${paymentHistory(id)}
      </section>
      <section class="teacher-detail-section"><h3>Домашние задания</h3>
        ${items.length ? items.map(item => { const state = status(item, id); return `<div class="teacher-detail-homework"><div><b>${html(item.title)}</b><small>${date(item.dueDate)}${item.kind === "pdf" ? " · PDF" : ""}</small>${state.state.review?.comment ? `<p>${html(state.state.review.comment)}</p>` : ""}</div><span class="teacher-status ${state.tone}">${state.label}</span><button class="teacher-link" data-teacher-review="${html(item.id)}" data-student="${html(id)}">${state.state.ready && !state.state.review ? "Проверить" : "Открыть"}</button></div>`; }).join("") : '<p class="teacher-muted">Домашних заданий пока нет</p>'}
      </section>
      <section class="teacher-detail-section"><h3>Диагностика и практика</h3><div class="teacher-detail-meta"><span>${diagnostic ? `Диагностика: ${diagnostic.totalCorrect}/5 · ${diagnostic.totalPercent}% · ${date(diagnostic.timestamp)}` : "Диагностика ещё не пройдена"}</span><span>${attempts.length ? `Последняя попытка: ${date(attempts[0].timestamp)}` : "Попыток пока нет"}</span></div><div class="teacher-attempt-groups">${window.TochkaAttemptHistory?.renderGroups(attempts, { getContext: row => { const assignment = attemptAssignments.get(String(row.assignmentId || "")); const course = courses.find(item => item.slug === row.courseSlug); return `${course?.shortTitle || course?.title || (String(row.courseSlug || "").startsWith("ege-") ? "ЕГЭ" : "ОГЭ")} · ${assignment?.title || (row.assignmentId ? "Домашняя работа" : "Практика")}`; } }) || ""}</div></section>
      <details class="teacher-detail-section"><summary>Доступ и родители</summary>
        <div class="teacher-course-access">${courses.map(course => { const access = auth.accessState(course.slug, student); return `<div><span>${html(course.title)}</span><b>${access.allowed ? "Открыт" : access.unlockDate ? `С ${date(access.unlockDate)}` : "Закрыт"}</b></div>`; }).join("")}</div>
        <p class="teacher-muted">${linkedParents.length ? linkedParents.map(parent => html(parent.name)).join(", ") : "Родители не привязаны"}</p>
        <button class="teacher-link" data-teacher-parent-for="${html(id)}">Добавить родителя</button>
      </details>
      <footer><button class="student-secondary" data-teacher-statistics="${html(id)}">${icon("chart-no-axes-combined")} Статистика</button><button class="student-secondary" data-teacher-preview="${html(id)}">${icon("eye")} Кабинет ученика</button><button class="student-secondary" data-teacher-edit-student="${html(id)}">Настройки доступа</button></footer>`);
  }

  function renderRows() {
    const list = $("#teacherRosterRows");
    if (!list) return;
    const selectedGroup = auth.groups().find(group => group.id === groupFilter);
    const rows = auth.students().filter(student => (!query || `${student.name} ${student.login} ${student.className} ${studentGroups(student.id)}`.toLowerCase().includes(query)) && (!groupFilter || (groupFilter === "ungrouped" ? !auth.groupsForStudent(student.id).length : selectedGroup?.studentIds.includes(student.id))));
    $("#teacherRosterCount").textContent = `Найдено: ${rows.length}`;
    list.innerHTML = rows.length ? `<div class="teacher-roster-heading"><span>Ученик</span><span>Домашние задания</span><span>Оплата</span><span>Последняя оценка</span><span></span></div>${rows.map(student => {
      const summary = metrics(student.id);
      const finances = paymentSummary(student.id);
      return `<div class="teacher-student-row"><button class="teacher-student-name" data-teacher-student="${html(student.id)}"><span class="teacher-initial">${html(student.name.trim()[0] || "?")}</span><span><b>${html(student.name)}</b><small>${html(studentGroups(student.id) || student.className)}</small></span></button><span class="teacher-student-work">${summary.waiting ? `<b class="teacher-status waiting">${summary.waiting} на проверке</b>` : `<span>${summary.active ? `${summary.active} в работе` : "Нет активных ДЗ"}</span>`}</span><span class="teacher-student-payment">${paymentStatus(finances)}</span><span class="teacher-student-grade">${summary.last ? `${summary.last.points}/${summary.last.maxPoints}` : "Пока нет"}</span><div class="teacher-row-actions"><button type="button" class="teacher-icon-button" data-payment-new="${html(student.id)}" aria-label="Записать оплату для ${html(student.name)}" title="Записать оплату">${icon("badge-russian-ruble")}</button><button type="button" class="teacher-icon-button" data-teacher-assign-student="${html(student.id)}" aria-label="Выдать домашнее задание для ${html(student.name)}" title="Выдать ДЗ">${icon("clipboard-plus")}</button></div></div>`;
    }).join("")}` : `<div class="teacher-empty"><h3>${auth.students().length ? "Никого не нашли" : "Добавьте первого ученика"}</h3>${auth.students().length ? '<button class="teacher-link" data-teacher-reset-search>Сбросить поиск и фильтр</button>' : '<button class="student-primary" data-teacher-new-student>Добавить ученика</button>'}</div>`;
  }

  function render() {
    if (!api || auth.currentUser()?.role !== "teacher") return;
    const students = auth.students();
    const groups = auth.groups();
    $("#teacherSummary").textContent = `Ученики: ${students.length} · Группы: ${groups.length}`;
    $("#studentTeacherPanel").innerHTML = `<div class="teacher-roster-toolbar">
      <div class="teacher-view-tabs" role="tablist" aria-label="Учебная база">${[["students", "Ученики", students.length], ["payments", "Оплаты", payments().length], ["groups", "Группы", groups.length]].map(([key, label, count]) => `<button type="button" role="tab" aria-selected="${mode === key}" data-teacher-view="${key}">${label} <span>${count}</span></button>`).join("")}</div>
      <div class="teacher-action-row">${mode === "payments" && students.length ? `<button class="student-secondary" data-payment-new>${icon("badge-russian-ruble")} Записать оплату</button>` : ""}<button class="student-secondary" data-teacher-new-group>${icon("users")} Новая группа</button><button class="student-primary" data-teacher-new-student>${icon("user-plus")} Новый ученик</button></div></div>
      ${mode === "students" ? `<div class="teacher-roster-filters"><label class="teacher-search-field">${icon("search")}<input type="search" id="teacherRosterSearch" placeholder="Имя, логин или группа" aria-label="Найти ученика" value="${html(query)}"></label><select id="teacherRosterGroup" aria-label="Группа"><option value="">Все группы</option><option value="ungrouped" ${groupFilter === "ungrouped" ? "selected" : ""}>Без группы</option>${groups.map(group => `<option value="${html(group.id)}" ${groupFilter === group.id ? "selected" : ""}>${html(group.name)}</option>`).join("")}</select><span id="teacherRosterCount" class="teacher-muted"></span></div><div id="teacherRosterRows"></div>` : mode === "payments" ? renderPaymentsOverview(students) : `<div class="teacher-group-list">${groups.length ? groups.map(group => {
        const members = students.filter(student => group.studentIds.includes(student.id));
        return `<article class="teacher-group"><header><h3>${html(group.name)}</h3><button class="teacher-icon-button" data-teacher-edit-group="${html(group.id)}" aria-label="Редактировать группу ${html(group.name)}" title="Редактировать группу">${icon("pencil")}</button></header><p>${members.length ? html(members.map(student => student.name).join(", ")) : "Нет учеников"}</p><small>Курсы: ${(group.courseSlugs || []).length} · Ученики: ${members.length}</small><footer><button class="teacher-link" data-teacher-group-members="${html(group.id)}">Список учеников</button><button class="student-primary" data-teacher-assign-group="${html(group.id)}" ${members.length ? "" : 'disabled title="Добавьте учеников в группу"'}>Выдать ДЗ</button></footer></article>`;
      }).join("") : '<div class="teacher-empty"><h3>Групп пока нет</h3><button class="student-primary" data-teacher-new-group>Создать группу</button></div>'}</div>`}`;
    renderRows();
    const rosterActions = $("#studentTeacherPanel .teacher-action-row");
    if (rosterActions) rosterActions.insertAdjacentHTML("afterbegin", `<a class="teacher-icon-button" href="connection.html" title="Данные и резервная копия" aria-label="Данные и резервная копия">${icon("database-backup")}</a>`);
    const home = $("#teacherQuickActions");
    home.hidden = false;
    home.innerHTML = `<div class="teacher-action-row"><button class="student-primary" data-start-homework>${icon("clipboard-plus")} Выдать ДЗ</button><button class="student-secondary" data-open-lesson-modal>${icon("calendar-plus")} Назначить занятие</button><button class="student-secondary" data-teacher-new-student>${icon("user-plus")} Добавить ученика</button><button class="teacher-link" data-teacher-show-queue>На проверке ${api.queueCount()}</button></div>`;
    const courseHead = $(".student-courses-card .student-card-head");
    courseHead.innerHTML = '<span>Ученики</span><button data-student-tab="teacher">Все ученики</button>';
    $("#studentCourseList").innerHTML = students.length ? students.slice(0, 5).map(student => { const summary = metrics(student.id); return `<button class="teacher-home-student" data-teacher-student="${html(student.id)}"><span class="teacher-initial">${html(student.name.trim()[0] || "?")}</span><span><b>${html(student.name)}</b><small>${html(studentGroups(student.id) || student.className)}</small></span><strong>${summary.waiting ? `${summary.waiting} на проверке` : summary.active ? `${summary.active} ДЗ` : "Нет ДЗ"}</strong>${icon("chevron-right")}</button>`; }).join("") : '<div class="teacher-empty"><b>Ученики ещё не добавлены</b><button class="teacher-link" data-teacher-new-student>Добавить ученика</button></div>';
    const parents = auth.parents();
    $("#parentSummary").textContent = `Аккаунты: ${parents.length}`;
    $("#studentParentPanel").innerHTML = `<div class="teacher-action-row"><button class="student-primary" data-teacher-new-parent ${students.length ? "" : "disabled"}>${icon("user-plus")} Добавить родителя</button></div>${parents.length ? parents.map(parent => `<div class="teacher-parent-row"><span><b>${html(parent.name)}</b><small>${html(students.filter(student => parent.studentIds.includes(student.id)).map(student => student.name).join(", ") || "Дети не привязаны")}</small></span><button class="teacher-link" data-teacher-edit-parent="${html(parent.id)}">Редактировать</button></div>`).join("") : `<div class="teacher-empty"><b>Родители пока не добавлены</b>${students.length ? "" : '<button class="teacher-link" data-teacher-new-student>Сначала добавить ученика</button>'}</div>`}`;
    paintIcons();
  }

  function init(callbacks) {
    if (auth.currentUser()?.role !== "teacher") return;
    api = callbacks;
    document.body.classList.add("is-teacher-workspace");
    const menu = $(".student-menu");
    const names = { home: ["Главная", "house"], teacher: ["Ученики", "users"], homework: ["Домашние задания", "clipboard-check"], statistics: ["Статистика", "chart-no-axes-combined"], season: ["Сезон", "trophy"], tasks: ["Курсы", "book-open"], schedule: ["Расписание", "calendar-days"], parents: ["Родители", "contact"] };
    Object.entries(names).forEach(([key, [label, symbol]]) => {
      const button = menu.querySelector(`[data-student-tab="${key}"]`);
      button.innerHTML = `${icon(symbol)}<span class="teacher-nav-label">${label}</span>`;
      menu.appendChild(button);
    });
    document.addEventListener("input", event => { if (event.target.id === "teacherRosterSearch") { query = event.target.value.trim().toLowerCase(); renderRows(); } });
    document.addEventListener("change", event => {
      if (event.target.id === "teacherRosterGroup") { groupFilter = event.target.value; renderRows(); }
      if (event.target.matches('#teacherDialog [name="fullAccess"]')) $("[data-teacher-course-schedule]").hidden = event.target.checked;
      if (event.target.matches('#teacherDialog [name="type"]')) {
        const form = event.target.form;
        const monthly = event.target.value === "monthly";
        form.querySelector("[data-payment-lessons]").hidden = monthly;
        form.querySelector('[name="lessons"]').disabled = monthly;
        form.querySelector("[data-payment-month]").hidden = !monthly;
        form.querySelectorAll('[name="validFrom"], [name="validUntil"]').forEach(input => { input.disabled = !monthly; });
      }
    });
    document.addEventListener("click", async event => {
      const button = event.target.closest("button");
      if (!button) return;
      const d = button.dataset;
      if ("teacherClose" in d) closeDialog();
      else if ("teacherNewStudent" in d) showStudentForm();
      else if ("teacherEditStudent" in d) showStudentForm(d.teacherEditStudent);
      else if ("teacherNewGroup" in d) showGroupForm();
      else if ("teacherEditGroup" in d) showGroupForm(d.teacherEditGroup);
      else if ("teacherStudent" in d) showStudent(d.teacherStudent);
      else if ("teacherNewParent" in d) showParentForm();
      else if ("teacherEditParent" in d) showParentForm(d.teacherEditParent);
      else if ("teacherParentFor" in d) showParentForm("", d.teacherParentFor);
      else if ("teacherView" in d) { mode = d.teacherView; render(); }
      else if ("teacherGroupMembers" in d) { groupFilter = d.teacherGroupMembers; query = ""; mode = "students"; render(); }
      else if ("teacherResetSearch" in d) { query = ""; groupFilter = ""; render(); }
      else if ("paymentNew" in d) showPaymentForm(d.paymentNew, "", Boolean(d.paymentReturnStudent));
      else if ("paymentEdit" in d) showPaymentForm("", d.paymentEdit, Boolean(d.paymentReturnStudent));
      else if ("paymentUse" in d) { try { await changePaymentUsage(d.paymentUse, Number(d.delta), d.student); } catch (error) { notify(error.message); } }
      else if ("paymentDelete" in d) { try { await deletePayment(d.paymentDelete, d.student); } catch (error) { notify(error.message); } }
      else if ("teacherAssignStudent" in d || "teacherAssignGroup" in d) { closeDialog(); api.assign({ studentId: d.teacherAssignStudent || "", groupId: d.teacherAssignGroup || "" }); }
      else if ("teacherLesson" in d) { closeDialog(); api.lesson(d.teacherLesson); }
      else if ("teacherReview" in d) { closeDialog(); api.review(d.teacherReview, d.student); }
      else if ("teacherShowQueue" in d) api.showQueue();
      else if ("teacherStatistics" in d) { closeDialog(); api.statistics(d.teacherStatistics); }
      else if ("teacherPreview" in d) {
        const tab = document.querySelector(".student-tab-panel.is-active")?.dataset.studentPanel || "teacher";
        try { auth.impersonate(d.teacherPreview, `index.html?tab=${encodeURIComponent(tab)}`); location.href = "index.html?tab=home"; }
        catch (error) { notify(error.message); }
      }
    });
    document.addEventListener("submit", async event => {
      const form = event.target.closest("[data-teacher-form]");
      if (!form) return;
      event.preventDefault();
      const data = new FormData(form);
      const id = form.dataset.id;
      try {
        if (form.dataset.teacherForm === "payment") { await savePayment(form, data); return; }
        const name = String(data.get("name") || "").trim();
        if (!name) throw new Error("Укажите имя или название");
        let result;
        if (form.dataset.teacherForm === "student") {
          const login = String(data.get("login") || "").trim();
          if (!login) throw new Error("Укажите логин");
          const patch = { name, login, password: String(data.get("password") || ""), className: String(data.get("className") || "").trim(), startDate: data.get("startDate"), fullAccess: data.has("fullAccess"), courseSlugs: data.getAll("courseSlug") };
          result = id ? await auth.updateStudent(id, patch) : await auth.createStudent(patch);
          const selectedGroups = new Set(data.getAll("groupId"));
          for (const group of auth.groups()) {
            const members = new Set(group.studentIds);
            if (selectedGroups.has(group.id)) members.add(result.id); else members.delete(result.id);
            if (members.size !== group.studentIds.length || selectedGroups.has(group.id) !== group.studentIds.includes(result.id)) await auth.updateGroup(group.id, { studentIds: [...members] });
          }
        } else if (form.dataset.teacherForm === "group") {
          const patch = { name, studentIds: data.getAll("studentId"), courseSlugs: data.getAll("courseSlug") };
          result = id ? await auth.updateGroup(id, patch) : await auth.createGroup(patch);
        } else {
          if (!data.getAll("studentId").length) throw new Error("Выберите ребёнка");
          const patch = { name, login: String(data.get("login") || "").trim(), password: data.get("password"), studentIds: data.getAll("studentId") };
          if (!patch.login) throw new Error("Укажите логин");
          result = id ? await auth.updateParent(id, patch) : await auth.createParent(patch);
        }
        closeDialog();
        api.refresh();
        notify(id ? "Изменения сохранены" : form.dataset.teacherForm === "group" ? `Группа «${result.name}» создана` : `Аккаунт «${result.name}» создан`);
        if (form.dataset.teacherForm === "student") showStudent(result.id);
      } catch (error) { form.querySelector(".teacher-form-error").textContent = error.message; }
    });
  }
  window.TochkaTeacherWorkspace = { init, render, notify };
})();
