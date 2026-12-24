# Inspired — TikTok Content Publishing Studio

Aplikasi web resmi di **https://inspired.my.id** untuk integrasi **TikTok Login Kit (OAuth 2.0 + PKCE)** dan **Content Posting API** (`user.info.basic`, `video.publish`, `video.upload`), siap dideploy ke **Vercel**.

## Struktur Utama

- `index.html` — Website produk resmi Inspired + Studio Upload & Publish TikTok.
- `api/` — Vercel Serverless Functions (`/api/me`, `/api/logout`, `/api/upload`, `/api/status`, `/api/auth/tiktok`, `/api/auth/callback`).
- `lib/tiktok.mjs` — Shared OAuth, session cookie terenkripsi (AES-256-GCM), dan integrasi TikTok API.
- `vercel.json` — Rewrite `/auth/tiktok` & `/auth/callback` ke Serverless Functions.
- `server.mjs` — Runner lokal (`node server.mjs`) untuk pengujian di `http://localhost:3000`.
- `terms.html` & `privacy.html` — Dokumen Terms of Service & Privacy Policy.

## Deploy ke Vercel (`https://inspired.my.id`)

1. **Push perubahan ke GitHub** lalu import repositori di Vercel Dashboard.
2. **Hubungkan domain `inspired.my.id`** pada *Project Settings → Domains*.
3. **Isi Environment Variables di Vercel** (*Project Settings → Environment Variables*):
   - `TIKTOK_CLIENT_KEY`
   - `TIKTOK_CLIENT_SECRET`
   - `TIKTOK_REDIRECT_URI` = `https://inspired.my.id/auth/callback`
   - `SESSION_SECRET` = *(string acak panjang minimal 32 karakter)*
4. **Update TikTok Developer Portal**:
   - **Website URL**: `https://inspired.my.id`
   - **Terms of Service URL**: `https://inspired.my.id/terms.html`
   - **Privacy Policy URL**: `https://inspired.my.id/privacy.html`
   - **Login Kit Redirect URI**: `https://inspired.my.id/auth/callback`
   - Verifikasi domain `inspired.my.id` di TikTok Developer Portal.

## Pengujian Lokal

```powershell
Copy-Item .env.example .env
# Isi TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, dan set TIKTOK_REDIRECT_URI=http://localhost:3000/auth/callback untuk tes lokal
node server.mjs
```
Buka `http://localhost:3000`.
