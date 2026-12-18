# Inspired — TikTok App Demo

Aplikasi web sederhana untuk demo **TikTok Login Kit (OAuth)** & **Content Posting API** sesuai kebutuhan App Review TikTok.

## Cara Menjalankan

1. **Siapkan `.env`**
   Salin `.env.example` menjadi `.env`, lalu isi `TIKTOK_CLIENT_KEY` dan `TIKTOK_CLIENT_SECRET` dari TikTok Developer Portal:
   ```powershell
   Copy-Item .env.example .env
   ```

2. **Daftarkan Redirect URI di TikTok Developer Portal**
   Pastikan pada pengaturan **Login Kit** di TikTok Developer Portal, Redirect URI berikut sudah ditambahkan:
   ```
   http://localhost:3000/auth/callback
   ```

3. **Jalankan Server**
   ```powershell
   node server.mjs
   ```
   Buka browser dan kunjungi `http://localhost:3000`.

## Alur Demo App Review TikTok

1. **Halaman Awal:** Tampilkan `http://localhost:3000` di browser (terlihat address bar dan tombol **Connect / Login with TikTok**).
2. **OAuth Login:** Klik **Connect / Login with TikTok** → muncul halaman izin TikTok dengan daftar scope (`user.info.basic`, `video.publish`, `video.upload`) → klik **Authorize**.
3. **Bukti Profil (`user.info.basic`):** Setelah kembali ke aplikasi, nama dan foto profil akun TikTok tampil di UI.
4. **Upload / Direct Post:** Pilih video pendek → isi Caption, pilih Privacy Level, centang konfirmasi → klik **Upload & Post to TikTok** hingga muncul status berhasil (`PUBLISH_COMPLETE` atau `SEND_TO_USER_INBOX`).
5. **Hasil di TikTok:** Buka akun TikTok tes di HP/web untuk menunjukkan video sudah masuk ke Profile atau Inbox/Draft.
