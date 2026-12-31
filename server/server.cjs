const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const { seedDemo } = require("./demo.cjs");
const { Store } = require("./store.cjs");
const root = path.resolve(__dirname, "..");
function createServer(options = {}) {
  const directory = options.directory || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share"), "Skatochka", options.demo ? "demo" : "instance");
  const store = new Store(root, directory);
  const marker = path.join(directory, "demo-instance");
  try {
    if (options.demo && store.initialized && !fs.existsSync(marker)) throw new Error("Choose a fresh directory for demo data.");
    if (!options.demo && fs.existsSync(marker)) throw new Error("Use a separate data directory for the non-demo instance.");
    if (options.demo && !store.initialized) {
      fs.writeFileSync(marker, "synthetic demo\n", { mode: 0o600 });
      seedDemo(store);
    }
    if (!store.initialized && options.password) store.setup({ login: "teacher", password: options.password });
  } catch (error) {
    store.close();
    throw error;
  }
  const tokenFile = path.join(directory, "setup-token.txt");
  let setupToken = store.initialized ? "" : fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, "utf8").trim() : crypto.randomBytes(32).toString("hex");
  if (setupToken) fs.writeFileSync(tokenFile, setupToken, { mode: 0o600 });
  if (store.initialized && fs.existsSync(tokenFile)) fs.unlinkSync(tokenFile);
  const failures = new Map();
  const secure = Boolean(options.secureCookie);
  const config = {
    name: String(options.name || "Skatochka").slice(0, 80),
    demo: Boolean(options.demo),
    timeZone: Intl.DateTimeFormat("en", { timeZone: options.timeZone || "UTC" }).resolvedOptions().timeZone
  };
  const cookie = token => "tochka_session=" + token + "; HttpOnly; SameSite=Strict; Path=/; " + (token ? "Max-Age=604800" : "Max-Age=0") + (secure ? "; Secure" : "");
  async function body(req, maxBytes = 36 * 1024 * 1024) {
    let length = 0;
    const chunks = [];
    for await (const chunk of req) {
      length += chunk.length;
      if (length > maxBytes) throw new Error("Слишком большой запрос");
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString() || "{}");
  }
  const json = (res, value, status = 200) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); };
  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
    try {
      const url = new URL(req.url, "http://localhost");
      const token = /(?:^|;\s*)tochka_session=([^;]+)/.exec(req.headers.cookie || "")?.[1] || "";
      let userId = store.userForToken(token);
      if (req.method === "POST") {
        if (req.headers.origin !== (secure ? "https://" : "http://") + req.headers.host || !String(req.headers["content-type"]).startsWith("application/json")) return json(res, { error: "Запрос отклонён" }, 403);
      }
      if (req.method === "GET" && url.pathname === "/api/config.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" });
        return res.end("window.__SKATOCHKA_CONFIG__=" + JSON.stringify(config) + ";");
      }
      if (url.pathname === "/api/health") return json(res, { ok: true, shared: true });
      if (url.pathname === "/api/bootstrap.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" });
        return res.end("window.__TOCHKA_BOOTSTRAP__=" + JSON.stringify(store.snapshot(userId)).replace(/</g, "\\u003c") + ";");
      }
      if (url.pathname.startsWith("/api/")) {
        if (req.method === "GET" && url.pathname === "/api/state") return json(res, store.snapshot(userId));
        if (req.method === "POST" && ["/api/login", "/api/setup"].includes(url.pathname)) {
          const data = await body(req, 8192);
          if (!data || typeof data.login !== "string" || data.login.length > 100 || typeof data.password !== "string" || data.password.length > 1024) return json(res, { error: "Invalid credentials" }, 400);
          const now = Date.now();
          for (const [address, entry] of failures) if (entry.until <= now) failures.delete(address);
          const key = req.socket.remoteAddress;
          if (!failures.has(key) && failures.size >= 10000) return json(res, { error: "Too many login attempts" }, 429);
          const rate = failures.get(key);
          if (rate?.until > Date.now() && rate.count >= 8) return json(res, { error: "Слишком много попыток. Подождите 10 минут." }, 429);
          try {
            let user;
            if (url.pathname === "/api/setup") {
              if (store.initialized || !setupToken || data.token !== setupToken) throw new Error("Ссылка настройки недействительна");
              user = store.setup(data);
              setupToken = "";
              if (fs.existsSync(tokenFile)) fs.unlinkSync(tokenFile);
            } else user = store.login(data.login, data.password);
            failures.delete(key);
            res.setHeader("Set-Cookie", cookie(store.session(user.id)));
            return json(res, { result: user, snapshot: store.snapshot(user.id) });
          } catch (error) {
            failures.set(key, { count: rate?.until > Date.now() ? rate.count + 1 : 1, until: Date.now() + 600000 });
            throw error;
          }
        }
        if (!userId) return json(res, { error: "Войдите в аккаунт" }, 401);
        if (req.method === "GET" && url.pathname === "/api/export") return json(res, store.exportData(userId));
        if (req.method === "GET" && url.pathname.startsWith("/api/files/")) {
          const file = store.file(userId, decodeURIComponent(url.pathname.slice(11)));
          res.writeHead(200, { "Content-Type": file.type, "Content-Length": file.size, "Content-Disposition": "inline; filename*=UTF-8''" + encodeURIComponent(file.name), "Cache-Control": "no-store" });
          return res.end(Buffer.from(file.blob));
        }
        if (req.method !== "POST") return json(res, { error: "Не найдено" }, 404);
        const data = await body(req, url.pathname === "/api/import" ? 256 * 1024 * 1024 : undefined);
        if (url.pathname === "/api/import") return json(res, { result: store.importData(userId, data), snapshot: store.snapshot(userId) });
        if (url.pathname === "/api/logout") {
          store.logout(token); res.setHeader("Set-Cookie", cookie(""));
          return json(res, { result: true, snapshot: store.snapshot(null) });
        }
        if (url.pathname === "/api/rpc") {
          if (!Array.isArray(data.args)) throw new Error("Некорректные аргументы");
          const result = store.rpc(userId, data.method, data.args);
          return json(res, { result, snapshot: store.snapshot(userId) });
        }
        if (url.pathname === "/api/storage") {
          store.setStorage(userId, data.key, data.value, data.expected);
          return json(res, { result: true, snapshot: store.snapshot(userId) });
        }
        if (url.pathname === "/api/files") return json(res, { result: store.upload(userId, data) });
        if (url.pathname === "/api/files/remove") { store.removeFile(userId, data.id); return json(res, { result: true }); }
        return json(res, { error: "Не найдено" }, 404);
      }
      if (!["GET", "HEAD"].includes(req.method)) return json(res, { error: "Метод не поддерживается" }, 405);
      const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
      if (pathname === "/admin.html") { res.writeHead(302, { Location: "/index.html?tab=teacher" }); return res.end(); }
      const legacyCourse = /^\/courses\/([a-z0-9-]+)\/index\.html$/.exec(pathname);
      if (legacyCourse && store.bank.window.OGE_COURSES.some(course => course.slug === legacyCourse[1])) {
        const params = new URLSearchParams({ course: legacyCourse[1] });
        if (url.searchParams.has("task")) params.set("task", url.searchParams.get("task"));
        res.writeHead(302, { Location: userId ? "/index.html?" + params : "/login.html" });
        return res.end();
      }
      const localPath = path.resolve(root, "." + pathname);
      const relative = path.relative(root, localPath).replaceAll("\\", "/");
      const allowed = !relative.startsWith("..") && !path.isAbsolute(relative) && (["assets", "data", "courses"].includes(relative.split("/")[0]) || (!relative.includes("/") && /\.(html|js|css|ico|svg)$/.test(relative)));
      if (!allowed || !fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) return json(res, { error: "Не найдено" }, 404);
      if (localPath.endsWith(".html") && !pathname.endsWith("/login.html") && !userId) { res.writeHead(302, { Location: "/login.html" }); return res.end(); }
      if (["/editor.html", "/connection.html"].includes(pathname) && store.engine(userId).auth.currentUser()?.role !== "teacher") return json(res, { error: "Доступ только преподавателю" }, 403);
      const types = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".woff2": "font/woff2" };
      res.setHeader("Content-Type", types[path.extname(localPath)] || "application/octet-stream");
      if (localPath.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-store");
        let html = fs.readFileSync(localPath, "utf8");
        const course = /data-course-slug=["']([^"']+)["']/.exec(html)?.[1];
        if (course) { res.writeHead(302, { Location: "/index.html?course=" + encodeURIComponent(course) + (url.searchParams.has("task") ? "&task=" + encodeURIComponent(url.searchParams.get("task")) : "") }); return res.end(); }
        html = html.replace(/(<script\s+src=["'][^"']*auth\.js[^"']*["'][^>]*>)/, '<script src="/api/bootstrap.js"></script><script src="/server-client.js?v=20261006-payments-2"></script>$1');
        return res.end(req.method === "HEAD" ? "" : html);
      }
      res.setHeader("Cache-Control", "no-cache");
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(localPath).pipe(res);
    } catch (error) { if (!res.headersSent) json(res, { error: error.message || "Не удалось выполнить запрос" }, 400); else res.end(); }
  });
  server.requestTimeout = 30000;
  server.on("close", () => store.close());
  return { server, store, get setupToken() { return setupToken; } };
}
if (require.main === module) {
  const app = createServer({ directory: process.env.TOCHKA_DATA_DIR, password: process.env.TOCHKA_TEACHER_PASSWORD, secureCookie: process.env.TOCHKA_SECURE_COOKIE === "1", demo: process.env.SKATOCHKA_DEMO === "1", name: process.env.SKATOCHKA_NAME, timeZone: process.env.SKATOCHKA_TIME_ZONE });
  const host = process.env.TOCHKA_HOST || "127.0.0.1", port = Number(process.env.PORT || 4174);
  app.server.listen(port, host, () => {
    console.log("Skatochka: http://" + host + ":" + app.server.address().port);
    if (app.setupToken) console.log("Owner setup is available. Read setup-token.txt from the private data directory.");
  });
}
module.exports = { createServer };
