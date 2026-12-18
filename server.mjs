import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { URL, fileURLToPath } from "node:url";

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
const CLIENT_KEY = process.env.TIKTOK_CLIENT_KEY || "";
const CLIENT_SECRET = process.env.TIKTOK_CLIENT_SECRET || "";
const REDIRECT_URI = process.env.TIKTOK_REDIRECT_URI || `http://localhost:${PORT}/auth/callback`;
const SCOPES = "user.info.basic,video.publish,video.upload";

const sessions = new Map();
const pendingStates = new Map();

const STATIC_FILES = {
  "/": { file: "app.html", type: "text/html; charset=utf-8" },
  "/terms.html": { file: "terms.html", type: "text/html; charset=utf-8" },
  "/privacy.html": { file: "privacy.html", type: "text/html; charset=utf-8" },
  "/tiktokM0tG0VKy1sN99V0cYziW5n2YVGjYhgQ7.txt": {
    file: "tiktokM0tG0VKy1sN99V0cYziW5n2YVGjYhgQ7.txt",
    type: "text/plain; charset=utf-8",
  },
};

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k) out[k] = decodeURIComponent(rest.join("="));
  }
  return out;
}

function getSession(req) {
  const sid = parseCookies(req).inspired_sid;
  return sid ? sessions.get(sid) || null : null;
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...extraHeaders });
  res.end(JSON.stringify(data));
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function tiktokApi(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`TikTok API returned non-JSON (${response.status}): ${text.slice(0, 200)}`);
  }
  if (!response.ok || (json.error && json.error.code && json.error.code !== "ok")) {
    const msg = json.error?.message || json.error_description || json.message || `HTTP ${response.status}`;
    throw new Error(`TikTok API error: ${msg}`);
  }
  return json;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://localhost:${PORT}`);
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

    if (req.method === "GET" && pathname === "/auth/tiktok") {
      if (!CLIENT_KEY || !CLIENT_SECRET) {
        return res.writeHead(302, {
          Location: "/?error=" + encodeURIComponent("Missing TIKTOK_CLIENT_KEY or TIKTOK_CLIENT_SECRET in .env"),
        }).end();
      }
      const state = crypto.randomBytes(16).toString("hex");
      const codeVerifier = crypto.randomBytes(32).toString("base64url");
      const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
      pendingStates.set(state, { createdAt: Date.now(), codeVerifier });

      const authUrl = new URL("https://www.tiktok.com/v2/auth/authorize/");
      authUrl.searchParams.set("client_key", CLIENT_KEY);
      authUrl.searchParams.set("scope", SCOPES);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      res.writeHead(302, { Location: authUrl.toString() });
      return res.end();
    }

    if (req.method === "GET" && pathname === "/auth/callback") {
      const err = reqUrl.searchParams.get("error");
      if (err) {
        return res.writeHead(302, { Location: `/?error=${encodeURIComponent(err)}` }).end();
      }
      const code = reqUrl.searchParams.get("code");
      const state = reqUrl.searchParams.get("state");
      const stateEntry = state ? pendingStates.get(state) : null;
      if (!code || !stateEntry) {
        return res.writeHead(302, { Location: "/?error=Invalid+OAuth+state+or+code" }).end();
      }
      pendingStates.delete(state);

      const tokenRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_key: CLIENT_KEY,
          client_secret: CLIENT_SECRET,
          code,
          grant_type: "authorization_code",
          redirect_uri: REDIRECT_URI,
          code_verifier: stateEntry.codeVerifier,
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        const msg = tokenData.error_description || tokenData.error || "Failed to exchange token";
        return res.writeHead(302, { Location: `/?error=${encodeURIComponent(msg)}` }).end();
      }

      const accessToken = tokenData.access_token;
      const userJson = await tiktokApi(
        "https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,avatar_url,display_name",
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );

      let creator = null;
      try {
        const creatorJson = await tiktokApi(
          "https://open.tiktokapis.com/v2/post/publish/creator_info/query/",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json; charset=UTF-8",
            },
          }
        );
        creator = creatorJson.data;
      } catch {
        // Optional fallback if creator_info fails
      }

      const sid = crypto.randomBytes(24).toString("hex");
      sessions.set(sid, {
        accessToken,
        openId: tokenData.open_id,
        user: userJson.data?.user || {},
        creator,
      });

      res.writeHead(302, {
        "Set-Cookie": `inspired_sid=${sid}; HttpOnly; Path=/; SameSite=Lax`,
        Location: "/",
      });
      return res.end();
    }

    if (req.method === "GET" && pathname === "/api/me") {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: "Not authenticated" });
      return sendJson(res, 200, { user: session.user, creator: session.creator });
    }

    if (req.method === "POST" && pathname === "/api/logout") {
      const sid = parseCookies(req).inspired_sid;
      if (sid) sessions.delete(sid);
      return sendJson(res, 200, { ok: true }, { "Set-Cookie": "inspired_sid=; HttpOnly; Path=/; Max-Age=0" });
    }

    if (req.method === "POST" && pathname === "/api/upload") {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: "Not authenticated" });

      const metaHeader = req.headers["x-upload-meta"];
      if (!metaHeader) return sendJson(res, 400, { error: "Missing X-Upload-Meta header" });
      const meta = JSON.parse(decodeURIComponent(metaHeader));
      const videoBuffer = await readRawBody(req);
      const videoSize = videoBuffer.length;
      if (!videoSize) return sendJson(res, 400, { error: "Empty video file" });

      const maxSingleChunk = 64 * 1024 * 1024;
      const chunkSize = videoSize <= maxSingleChunk ? videoSize : 10 * 1024 * 1024;
      const totalChunkCount = Math.floor(videoSize / chunkSize);

      const isDirect = meta.mode !== "inbox";
      const initUrl = isDirect
        ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
        : "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";

      const initPayload = isDirect
        ? {
            post_info: {
              title: meta.title || "",
              privacy_level: meta.privacy_level || "SELF_ONLY",
              disable_duet: Boolean(meta.disable_duet),
              disable_comment: Boolean(meta.disable_comment),
              disable_stitch: Boolean(meta.disable_stitch),
            },
            source_info: {
              source: "FILE_UPLOAD",
              video_size: videoSize,
              chunk_size: chunkSize,
              total_chunk_count: totalChunkCount,
            },
          }
        : {
            source_info: {
              source: "FILE_UPLOAD",
              video_size: videoSize,
              chunk_size: chunkSize,
              total_chunk_count: totalChunkCount,
            },
          };

      const initRes = await tiktokApi(initUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify(initPayload),
      });

      const { publish_id, upload_url } = initRes.data;
      const mimeType = meta.mime_type || "video/mp4";

      for (let i = 0; i < totalChunkCount; i++) {
        const start = i * chunkSize;
        const end = i === totalChunkCount - 1 ? videoSize : (i + 1) * chunkSize;
        const chunk = videoBuffer.subarray(start, end);
        const putRes = await fetch(upload_url, {
          method: "PUT",
          headers: {
            "Content-Type": mimeType,
            "Content-Length": String(chunk.length),
            "Content-Range": `bytes ${start}-${end - 1}/${videoSize}`,
          },
          body: chunk,
        });
        if (!putRes.ok && putRes.status !== 201 && putRes.status !== 206) {
          const errText = await putRes.text();
          throw new Error(`Chunk upload failed (${putRes.status}): ${errText}`);
        }
      }

      return sendJson(res, 200, { publish_id });
    }

    if (req.method === "GET" && pathname === "/api/status") {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: "Not authenticated" });
      const publishId = reqUrl.searchParams.get("publish_id");
      if (!publishId) return sendJson(res, 400, { error: "Missing publish_id" });

      const statusRes = await tiktokApi("https://open.tiktokapis.com/v2/post/publish/status/fetch/", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({ publish_id: publishId }),
      });
      return sendJson(res, 200, statusRes);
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
