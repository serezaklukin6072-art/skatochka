(function () {
  const auth = window.TochkaAuth, remote = window.TochkaRemote;
  const message = document.querySelector("#connectionMessage");
  const exportButton = document.querySelector("#exportData"), importButton = document.querySelector("#importData");
  if (auth.currentUser()?.role !== "teacher" || auth.previewInfo()) {
    document.querySelector("main").innerHTML = '<h1>Доступ только преподавателю</h1><a href="login.html">Войти</a>';
    return;
  }
  document.querySelector("#connectionMode").textContent = remote ? "Общий кабинет · данные на сервере" : "Локальный кабинет · данные только в этом браузере";
  document.querySelector("#importSection").hidden = !remote;
  async function localBackup() {
    const storage = Object.fromEntries(Object.keys(window.localStorage).filter(key => /^tochka-(users-v1|groups-v1|homework-assignments-v1|attempts-v1|diagnostics-v1|schedule-events-v1|seasons-v1|season-names-v1|custom-tasks|course-)/.test(key)).map(key => [key, window.localStorage.getItem(key)]));
    const ids = new Set(auth.homeworkAssignments().flatMap(work => [work.pdf?.id, ...Object.values(work.submissions || {}).flatMap(item => (item.files || [item.file]).map(file => file?.id))]).filter(Boolean));
    for (const event of JSON.parse(auth.storage.getItem("tochka-schedule-events-v1") || "[]")) for (const file of event.files || []) ids.add(file.id);
    const files = [];
    for (const id of ids) {
      const record = await window.TochkaHomeworkFiles.get(id);
      if (!record?.blob) throw new Error("Не найдено вложение " + id + ". Копия не создана.");
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(record.blob);
      });
      files.push({ id, name: record.name, type: record.type, size: record.size, base64 });
    }
    return { format: "tochka-backup-v1", storage, files };
  }
  exportButton.addEventListener("click", async () => {
    exportButton.disabled = true;
    message.textContent = "Подготавливаем копию…";
    try {
      const data = remote ? await remote.request("/api/export") : await localBackup();
      const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = "tochka-backup-" + new Date().toISOString().slice(0, 10) + ".json"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      message.textContent = "Резервная копия готова";
    } catch (error) { message.textContent = error.message || "Не удалось создать копию"; }
    finally { exportButton.disabled = false; }
  });
  document.querySelector("#importFile").addEventListener("change", event => { importButton.disabled = !event.target.files.length; });
  importButton.addEventListener("click", async () => {
    const file = document.querySelector("#importFile").files[0];
    if (!file || !confirm("Перенести учеников, домашние работы и результаты в этот серверный кабинет?")) return;
    importButton.disabled = true;
    message.textContent = "Переносим данные…";
    try {
      if (file.size > 250 * 1024 * 1024) throw new Error("Копия больше 250 МБ. Перенос не начат.");
      const result = await remote.call("/api/import", JSON.parse(await file.text()));
      message.textContent = "Перенесено учеников: " + result.students + ". Вложений: " + result.files + ".";
    } catch (error) { message.textContent = error.message || "Не удалось перенести данные. Исходная копия не изменена."; }
    finally { importButton.disabled = false; }
  });
})();
