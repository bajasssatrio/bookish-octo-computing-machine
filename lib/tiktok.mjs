import crypto from "node:crypto";
import { URL } from "node:url";

const SCOPES = "user.info.basic,video.publish,video.upload";
const SESSION_COOKIE = "inspired_sid";
const OAUTH_COOKIE = "inspired_oauth";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const OAUTH_TTL_MS = 10 * 60 * 1000;

export function getConfig(req) {
  const clientKey = process.env.TIKTOK_CLIENT_KEY || "";
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET || "";
  const baseUrl = getBaseUrl(req);
  const redirectUri = process.env.TIKTOK_REDIRECT_URI || `${baseUrl}/auth/callback`;
  const sessionSecret = process.env.SESSION_SECRET || clientSecret || "inspired-local-dev-secret";
  return { clientKey, clientSecret, redirectUri, sessionSecret, baseUrl };
}

export function getBaseUrl(req) {
  const protoHeader = req?.headers?.["x-forwarded-proto"];
  const proto = typeof protoHeader === "string" && protoHeader.includes("https") ? "https" : "http";
  const host = req?.headers?.["x-forwarded-host"] || req?.headers?.host || `localhost:${process.env.PORT || 3000}`;
  return `${proto}://${host}`;
}

function isSecureRequest(req, redirectUri = "") {
  const proto = String(req?.headers?.["x-forwarded-proto"] || "");
  return proto.includes("https") || redirectUri.startsWith("https://");
}

function deriveKey(secret) {
  return crypto.createHash("sha256").update(String(secret)).digest();
}

function encryptPayload(payload, secret) {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

function decryptPayload(token, secret) {
  if (!token) return null;
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const key = deriveKey(secret);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plain);
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(req) {
  const out = {};
  const header = req?.headers?.cookie || "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function buildCookie(name, value, { maxAgeSec, secure } = {}) {
  const attrs = [`${name}=${encodeURIComponent(value)}`, "HttpOnly", "Path=/", "SameSite=Lax"];
  if (typeof maxAgeSec === "number") attrs.push(`Max-Age=${maxAgeSec}`);
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

export function getSession(req) {
  const { sessionSecret } = getConfig(req);
  const token = parseCookies(req)[SESSION_COOKIE];
  return decryptPayload(token, sessionSecret);
}

export function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...extraHeaders });
  res.end(JSON.stringify(data));
}

export function redirect(res, location, cookies = []) {
  const headers = { Location: location };
  if (cookies.length) headers["Set-Cookie"] = cookies;
  res.writeHead(302, headers);
  res.end();
}

export function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
  if (req.body instanceof Uint8Array) return Promise.resolve(Buffer.from(req.body));
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export async function tiktokApi(url, options = {}) {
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

export async function handleAuthStart(req, res) {
  const { clientKey, clientSecret, redirectUri, sessionSecret } = getConfig(req);
  if (!clientKey || !clientSecret) {
    return redirect(
      res,
      "/?error=" + encodeURIComponent("Missing TIKTOK_CLIENT_KEY or TIKTOK_CLIENT_SECRET environment variables")
    );
  }

  const state = crypto.randomBytes(16).toString("hex");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  const oauthToken = encryptPayload(
    { state, codeVerifier, exp: Date.now() + OAUTH_TTL_MS },
    sessionSecret
  );

  const authUrl = new URL("https://www.tiktok.com/v2/auth/authorize/");
  authUrl.searchParams.set("client_key", clientKey);
  authUrl.searchParams.set("scope", SCOPES);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const secure = isSecureRequest(req, redirectUri);
  return redirect(res, authUrl.toString(), [
    buildCookie(OAUTH_COOKIE, oauthToken, { maxAgeSec: 600, secure }),
  ]);
}

export async function handleAuthCallback(req, res) {
  const { clientKey, clientSecret, redirectUri, sessionSecret, baseUrl } = getConfig(req);
  const secure = isSecureRequest(req, redirectUri);
  const clearOauthCookie = buildCookie(OAUTH_COOKIE, "", { maxAgeSec: 0, secure });

  const reqUrl = new URL(req.url, baseUrl);
  const err = reqUrl.searchParams.get("error");
  if (err) {
    return redirect(res, `/?error=${encodeURIComponent(err)}`, [clearOauthCookie]);
  }

  const code = reqUrl.searchParams.get("code");
  const state = reqUrl.searchParams.get("state");
  const pending = decryptPayload(parseCookies(req)[OAUTH_COOKIE], sessionSecret);

  if (!code || !state || !pending || pending.state !== state) {
    return redirect(res, "/?error=Invalid+or+expired+OAuth+state", [clearOauthCookie]);
  }

  const tokenRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code_verifier: pending.codeVerifier,
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    const msg = tokenData.error_description || tokenData.error || "Failed to exchange token";
    return redirect(res, `/?error=${encodeURIComponent(msg)}`, [clearOauthCookie]);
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
    const rawCreator = creatorJson.data;
    if (rawCreator) {
      creator = {
        creator_username: rawCreator.creator_username || "",
        privacy_level_options: Array.isArray(rawCreator.privacy_level_options)
          ? rawCreator.privacy_level_options
          : [],
        comment_disabled: Boolean(rawCreator.comment_disabled),
        duet_disabled: Boolean(rawCreator.duet_disabled),
        stitch_disabled: Boolean(rawCreator.stitch_disabled),
        max_video_post_duration_sec: rawCreator.max_video_post_duration_sec || null,
      };
    }
  } catch {
    // Optional fallback if creator_info fails
  }

  const rawUser = userJson.data?.user || {};
  const sessionToken = encryptPayload(
    {
      accessToken,
      openId: tokenData.open_id,
      user: {
        display_name: rawUser.display_name || "TikTok User",
        avatar_url: rawUser.avatar_url || "",
      },
      creator,
      exp: Date.now() + SESSION_TTL_MS,
    },
    sessionSecret
  );

  return redirect(res, "/", [
    clearOauthCookie,
    buildCookie(SESSION_COOKIE, sessionToken, { maxAgeSec: 86400, secure }),
  ]);
}

export async function handleMe(req, res) {
  const session = getSession(req);
  if (!session) return sendJson(res, 401, { error: "Not authenticated" });
  return sendJson(res, 200, { user: session.user, creator: session.creator });
}

export async function handleLogout(req, res) {
  const { redirectUri } = getConfig(req);
  const secure = isSecureRequest(req, redirectUri);
  return sendJson(
    res,
    200,
    { ok: true },
    { "Set-Cookie": buildCookie(SESSION_COOKIE, "", { maxAgeSec: 0, secure }) }
  );
}

export async function handleUpload(req, res) {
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

export async function handleStatus(req, res) {
  const session = getSession(req);
  if (!session) return sendJson(res, 401, { error: "Not authenticated" });

  const reqUrl = new URL(req.url, getBaseUrl(req));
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

export function createRouteHandler(allowedMethod, fn) {
  return async function handler(req, res) {
    if (req.method !== allowedMethod) {
      return sendJson(res, 405, { error: "Method not allowed" });
    }
    try {
      return await fn(req, res);
    } catch (err) {
      console.error(err);
      return sendJson(res, 500, { error: err.message || "Internal server error" });
    }
  };
}
