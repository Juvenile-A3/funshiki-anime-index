import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, extname, sep } from "node:path";
import { spawn } from "node:child_process";
import { prepareSite } from "./site-data.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const production = process.argv.includes("--dist");
const servedRoot = resolve(root, production ? "dist" : "site");
const generated = production ? null : (await prepareSite(root)).files;
const notFound = generated?.get("404.html") ?? await readFile(resolve(servedRoot, "404.html"));
const types = {
  ".html": "text/html; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    const relative = path.slice(1) + (path.endsWith("/") ? "index.html" : "");
    const source = production
      ? `dist/${relative}`
      : path === "/catalog.json"
        ? "data/catalog.json"
        : path === "/about.json"
          ? "config/about.json"
        : path === "/config.json"
          ? "config/site.json"
          : `site/${relative}`;
    const file = resolve(root, source);
    const allowedData = !production && (path === "/catalog.json" || path === "/config.json" || path === "/about.json");
    if (!allowedData && !file.startsWith(servedRoot + sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (!extname(file) && !path.startsWith("//") &&
        (production ? (await stat(file)).isDirectory() : generated.has(relative + "/index.html"))) {
      res.writeHead(301, { Location: url.pathname + "/" + url.search });
      res.end();
      return;
    }
    const content = generated?.get(relative) ?? await readFile(file);
    res.writeHead(200, {
      "Content-Type": types[extname(file)] || "application/octet-stream",
      "Cache-Control": /^\/assets\/(covers\/\d+-[a-f0-9]{16}\.webp|data\/(index|metadata|\d+)-[a-f0-9]{16}\.json)$/.test(path)
        ? "public, max-age=31536000, immutable" : "no-store",
    });
    res.end(content);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "EISDIR") {
      res.writeHead(404, {"Content-Type": types[".html"], "Cache-Control": "no-store"});
      res.end(notFound);
    } else {
      res.writeHead(error instanceof URIError ? 400 : 500);
      res.end();
    }
  }
});
// Keep the published site away from old workbench/mobile origins (4173–4175).
// Their service workers can serve an old offline shell even after the server changes.
let port = production ? 4180 : 4173;
server.on("error", (error) => {
  if (production && error.code === "EADDRINUSE" && port < 4193) {
    server.listen(++port, "127.0.0.1");
    return;
  }
  console.error(error.code === "EADDRINUSE"
    ? `预览端口已被占用（${production ? "4180–4193" : "4173"}），请关闭旧的预览窗口后重试。`
    : error.message);
  process.exitCode = 1;
});
server.on("listening", () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`${production ? "发布版预览（dist）" : "开发预览"}: ${url}`);
  console.log("保持此窗口开启；按 Ctrl+C 停止。修改网页或公开数据后，请重新启动预览。");
  if (process.argv.includes("--open")) {
    const command = process.platform === "win32" ? "powershell.exe" : process.platform === "darwin" ? "open" : "xdg-open";
    const args = process.platform === "win32" ? ["-NoProfile", "-Command", `Start-Process '${url}'`] : [url];
    const browser = spawn(command, args, { stdio: "ignore", windowsHide: true });
    browser.on("error", () => console.log(`请手动打开浏览器访问 ${url}`));
    browser.unref();
  }
});
server.listen(port, "127.0.0.1");
