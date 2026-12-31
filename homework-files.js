(function () {
  const DB_NAME = "tochka-homework-files-v1";
  const STORE_NAME = "files";
  const MAX_BYTES = 25 * 1024 * 1024;

  function openDatabase(name = DB_NAME) {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("Хранилище файлов недоступно в этом браузере"));
        return;
      }
      const request = window.indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Не удалось открыть хранилище PDF"));
    });
  }

  function runTransaction(mode, action, name = DB_NAME) {
    return openDatabase(name).then((database) => new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const store = transaction.objectStore(STORE_NAME);
      let result;
      transaction.oncomplete = () => {
        database.close();
        resolve(result);
      };
      transaction.onerror = () => {
        database.close();
        reject(transaction.error || new Error("Не удалось сохранить PDF"));
      };
      transaction.onabort = transaction.onerror;
      try {
        result = action(store);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    }));
  }

  function validatePdf(file) {
    if (!(file instanceof Blob) || !file.size) throw new Error("Выберите PDF-файл");
    const name = String(file.name || "homework.pdf");
    const type = String(file.type || "").toLowerCase();
    if (!name.toLowerCase().endsWith(".pdf") && type !== "application/pdf") throw new Error("Можно прикрепить только PDF-файл");
    if (file.size > MAX_BYTES) throw new Error("PDF должен быть не больше 25 МБ");
    return name;
  }

  async function save(file, solution = false) {
    const name = solution ? await validateSolution(file) : validatePdf(file);
    const preview = window.TochkaAuth?.previewInfo?.();
    if (window.TochkaRemote && !preview) {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
        reader.readAsDataURL(file);
      });
      return window.TochkaRemote.call("/api/files", { name, type: solution ? file.type : "application/pdf", base64 });
    }
    const record = {
      id: `${preview ? "preview-" : ""}pdf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
      name,
      size: Number(file.size || 0),
      type: solution ? file.type : "application/pdf",
      blob: file,
      createdAt: new Date().toISOString()
    };
    await runTransaction("readwrite", (store) => store.put(record), preview?.fileDb || DB_NAME);
    return { id: record.id, name: record.name, size: record.size, type: record.type };
  }

  async function validateSolution(file) {
    if (!(file instanceof Blob) || !file.size) throw new Error("Прикрепите PDF или фото решения");
    if (file.size > MAX_BYTES) throw new Error("Файл должен быть не больше 25 МБ");
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const ascii = String.fromCharCode(...bytes);
    const valid = file.type === "application/pdf" ? ascii.startsWith("%PDF-")
      : file.type === "image/png" ? bytes[0] === 137 && ascii.slice(1, 4) === "PNG"
      : file.type === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : file.type === "image/webp" ? ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP" : false;
    if (!valid) throw new Error("Поддерживаются PDF и фотографии PNG, JPG или WebP");
    return String(file.name || "solution");
  }

  async function get(id) {
    const cleanId = String(id || "").trim();
    if (!cleanId) return null;
    const preview = window.TochkaAuth?.previewInfo?.();
    if (cleanId.startsWith("preview-") && !preview) return null;
    if (window.TochkaRemote && !cleanId.startsWith("preview-")) {
      const response = await fetch("/api/files/" + encodeURIComponent(cleanId), { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("Файл недоступен на сервере");
      const blob = await response.blob();
      const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(response.headers.get("Content-Disposition") || "")?.[1] || "solution");
      return { id: cleanId, name, blob, type: blob.type, size: blob.size };
    }
    const database = await openDatabase(cleanId.startsWith("preview-") ? preview.fileDb : DB_NAME);
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(cleanId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Не удалось открыть PDF"));
      transaction.oncomplete = () => database.close();
      transaction.onerror = () => database.close();
    });
  }

  async function remove(id) {
    const cleanId = String(id || "").trim();
    if (!cleanId) return;
    const preview = window.TochkaAuth?.previewInfo?.();
    if (preview && !cleanId.startsWith("preview-")) return;
    if (!preview && cleanId.startsWith("preview-")) return;
    if (window.TochkaRemote && !preview) { await window.TochkaRemote.call("/api/files/remove", { id: cleanId }); return; }
    await runTransaction("readwrite", (store) => store.delete(cleanId), preview?.fileDb || DB_NAME);
  }

  function formatSize(bytes) {
    const value = Math.max(0, Number(bytes || 0));
    if (value < 1024) return `${value} Б`;
    if (value < 1024 * 1024) return `${Math.round(value / 1024)} КБ`;
    return `${(value / (1024 * 1024)).toFixed(value >= 10 * 1024 * 1024 ? 0 : 1).replace(".", ",")} МБ`;
  }

  window.TochkaHomeworkFiles = { save, saveSolution: file => save(file, true), validateSolution, get, remove, formatSize, maxBytes: MAX_BYTES };
})();
