(function () {
  const auth = window.TochkaAuth;
  const files = window.TochkaHomeworkFiles;
  const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const attachments = submission => submission?.files?.length ? submission.files : submission?.file ? [submission.file] : [];

  function renderFiles(assignment, studentId) {
    const submission = assignment.submissions?.[studentId];
    if (!submission) return "";
    const list = attachments(submission);
    if (!list.length && assignment.kind !== "pdf" && !assignment.pdf?.id) return "";
    const title = auth.currentUser()?.id === studentId ? "Моё решение" : "Решение ученика";
    return '<div class="homework-solution-files"><b>' + title + '</b>' + (list.length
      ? list.map(file => '<button class="student-secondary" type="button" data-solution-view="' + html(file.id) + '"><i data-lucide="file-check-2" aria-hidden="true"></i><span>' + html(file.name) + '</span><small>' + html(files.formatSize(file.size)) + '</small></button>').join("")
      : '<p>Решение ещё не прикреплено.</p>' + (auth.currentUser()?.id === studentId && !assignment.reviews?.[studentId] ? '<button class="student-secondary" data-submit-homework-pdf="' + html(assignment.id) + '">Прикрепить решение</button>' : ""))
      + (submission.comment ? '<p>' + html(submission.comment) + '</p>' : "") + "</div>";
  }

  function open(assignment, onSaved) {
    if (auth.currentUser()?.role !== "student" || assignment.reviews?.[auth.currentUser().id]) return;
    document.querySelector("#homeworkSolutionDialog")?.remove();
    const dialog = document.createElement("dialog");
    dialog.id = "homeworkSolutionDialog";
    dialog.className = "homework-solution-dialog";
    dialog.setAttribute("aria-labelledby", "solutionDialogTitle");
    dialog.innerHTML = '<form id="homeworkSolutionForm"><header><div><span>Сдать домашнюю работу</span><h2 id="solutionDialogTitle">' + html(assignment.title) + '</h2></div><button type="button" data-solution-close aria-label="Закрыть"><i data-lucide="x" aria-hidden="true"></i></button></header><label>Решение в PDF или на фото<input name="solutionFiles" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp" multiple required></label><small>До 10 файлов, вместе не больше 25 МБ</small><ul data-solution-list></ul><label>Комментарий преподавателю<textarea name="comment" rows="3" maxlength="3000"></textarea></label><p data-solution-message role="status" aria-live="polite"></p><footer><button class="student-secondary" type="button" data-solution-close>Отмена</button><button class="student-primary" type="submit">Сдать работу</button></footer></form>';
    document.body.append(dialog);
    window.lucide?.createIcons();
    let busy = false;
    const close = () => { if (!busy) { dialog.close(); dialog.remove(); } };
    dialog.querySelectorAll("[data-solution-close]").forEach(button => button.addEventListener("click", close));
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
    const input = dialog.querySelector("input");
    const message = dialog.querySelector("[data-solution-message]");
    input.addEventListener("change", () => {
      message.textContent = "";
      dialog.querySelector("[data-solution-list]").innerHTML = Array.from(input.files).map(file => "<li>" + html(file.name) + " · " + html(files.formatSize(file.size)) + "</li>").join("");
    });
    dialog.querySelector("form").addEventListener("submit", async event => {
      event.preventDefault();
      if (busy) return;
      const picked = Array.from(input.files);
      const saved = [];
      let committed = false;
      try {
        if (!picked.length || picked.length > 10 || picked.reduce((sum, file) => sum + file.size, 0) > files.maxBytes) throw new Error("Выберите до 10 файлов общим размером не больше 25 МБ");
        for (const file of picked) await files.validateSolution(file);
        busy = true;
        dialog.querySelectorAll("button, input, textarea").forEach(node => { node.disabled = true; });
        message.textContent = "Сохраняем решение…";
        const comment = dialog.querySelector("textarea").value;
        for (const file of picked) saved.push(await files.saveSolution(file));
        await auth.submitHomeworkAssignment(assignment.id, { files: saved, comment });
        committed = true;
        busy = false;
        close();
        onSaved?.();
        window.TochkaTeacherWorkspace?.notify("Решение отправлено преподавателю");
      } catch (error) {
        if (!committed) for (const file of saved) await files.remove(file.id).catch(() => {});
        busy = false;
        message.textContent = error.message || "Не удалось отправить решение. Попробуйте ещё раз.";
        dialog.querySelectorAll("button, input, textarea").forEach(node => { node.disabled = false; });
      }
    });
    dialog.showModal();
  }

  async function view(id, title = auth.currentUser()?.role === "student" ? "Моё решение" : "Решение ученика") {
    const dialog = document.createElement("dialog");
    dialog.className = "homework-solution-dialog homework-solution-viewer";
    dialog.setAttribute("aria-label", title);
    dialog.innerHTML = '<header><h2>Решение ученика</h2><button aria-label="Закрыть"><i data-lucide="x"></i></button></header><p role="status">Загружаем файл…</p><div data-file-view></div><footer></footer>';
    document.body.append(dialog);
    dialog.querySelector("h2").textContent = title;
    window.lucide?.createIcons();
    let url = "";
    const close = () => { dialog.close(); dialog.remove(); if (url) URL.revokeObjectURL(url); };
    dialog.querySelector("button").addEventListener("click", close);
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
    dialog.showModal();
    try {
      const record = await files.get(id);
      if (!record?.blob) throw new Error("Файл не найден. Обратитесь к преподавателю.");
      if (!dialog.isConnected) return;
      url = URL.createObjectURL(record.blob);
      dialog.querySelector("p").textContent = record.name;
      dialog.querySelector("[data-file-view]").innerHTML = record.type === "application/pdf"
        ? '<iframe src="' + html(url) + '" title="PDF решения"></iframe>'
        : '<img src="' + html(url) + '" alt="Фото решения">';
      dialog.querySelector("footer").innerHTML = '<a class="student-primary" href="' + html(url) + '" download="' + html(record.name) + '">Скачать файл</a>';
    } catch (error) { dialog.querySelector("p").textContent = error.message; }
  }
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-solution-view]");
    if (button) view(button.dataset.solutionView);
  });
  window.TochkaHomeworkSubmission = { open, renderFiles, view };
})();
