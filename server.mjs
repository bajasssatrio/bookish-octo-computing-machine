import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { URL, fileURLToPath } from "node:url";
import {
  getBaseUrl,
  handleAuthCallback,
  handleAuthStart,
  handleLogout,
  handleMe,
  handleStatus,
  handleUpload,
  sendJson,
} from "./lib/tiktok.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Load .env file if present without requiring external packages. */
function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadEnv();

const PORT = Number(process.env.PORT || 3000);

const STATIC_FILES = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.html": { file: "app.html", type: "text/html; charset=utf-8" },
  "/callback.html": { file: "callback.html", type: "text/html; charset=utf-8" },
  "/terms.html": { file: "terms.html", type: "text/html; charset=utf-8" },
  "/privacy.html": { file: "privacy.html", type: "text/html; charset=utf-8" },
  "/tiktokM0tG0VKy1sN99V0cYziW5n2YVGjYhgQ7.txt": {
    file: "tiktokM0tG0VKy1sN99V0cYziW5n2YVGjYhgQ7.txt",
    type: "text/plain; charset=utf-8",
  },
  "/tiktokBBuy3yzcbXF9TLfw4zEhRjZ6PleUK01f.txt": {
    file: "tiktokBBuy3yzcbXF9TLfw4zEhRjZ6PleUK01f.txt",
    type: "text/plain; charset=utf-8",
  },
};

const API_ROUTES = {
  "GET /auth/tiktok": handleAuthStart,
  "GET /api/auth/tiktok": handleAuthStart,
  "GET /auth/callback": handleAuthCallback,
  "GET /api/auth/callback": handleAuthCallback,
  "GET /api/me": handleMe,
  "POST /api/logout": handleLogout,
  "POST /api/upload": handleUpload,
  "GET /api/status": handleStatus,
};

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, getBaseUrl(req));
    const pathname = reqUrl.pathname;

    if (req.method === "GET" && STATIC_FILES[pathname]) {
      const { file, type } = STATIC_FILES[pathname];
      const fullPath = path.join(__dirname, file);
      if (!fs.existsSync(fullPath)) {
        res.writeHead(404);
        return res.end("Not found");
      }
      res.writeHead(200, { "Content-Type": type });
      return fs.createReadStream(fullPath).pipe(res);
    }

    const handler = API_ROUTES[`${req.method} ${pathname}`];
    if (handler) {
      return await handler(req, res);
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

server.listen(PORT, () => {
  console.log(`Inspired app running at http://localhost:${PORT}`);
});
