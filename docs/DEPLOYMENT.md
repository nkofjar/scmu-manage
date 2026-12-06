# SCMU — Instalasi dan operasi

## Batas izin

Restart layanan bukan provisioning. Jangan install, generate Prisma, migrate, seed, build, menghapus database atau mengganti secret hanya karena diminta menjalankan ulang aplikasi. Periksa database tujuan, backup dan izin perubahan terlebih dahulu. Tidak ada kredensial default yang dipublikasikan di panduan.

## Demo Windows yang sudah tersedia

Gunakan `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1 -RuntimeOnly` dari root. Cluster demo harus sudah berjalan di loopback 55432, secret/dependensi/Prisma Client sudah tersedia. Frontend Vite dev menggunakan source. Tidak ada fallback provisioning otomatis bila prasyarat gagal. Detail: [DEMO](DEMO.md).

`-SkipSeed` **bukan** restart ringan: tetap install bila perlu, generate, migrate deploy dan build. Jalur normal tanpa switch tersebut dapat menjalankan seed. Hentikan hanya proses proyek yang terverifikasi; jangan menganggap port yang sama membuktikan kepemilikan.

## Provisioning manual yang disetujui

Node.js 22.13+ seri 22 atau 24+, npm dan PostgreSQL kompatibel. Salin contoh environment hanya jika file tujuan belum ada; isi konfigurasi secara privat. Jangan menyalin environment demo ke production.

```bash
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Di terminal terpisah: `cd frontend`, `npm ci`, lalu `npm run dev`. Ini langkah development/provisioning, bukan prosedur restart. Backend default 5000, Vite dev 5173. Di Windows, Prisma DLL yang terkunci perlu ditangani dengan penghentian proses proyek yang benar dan izin restart, bukan mematikan semua Node.

## Docker Compose

Periksa `docker-compose.yml` dan konfigurasi root secara privat. Stack memakai PostgreSQL 15, backend 5000 dan frontend 3000. Setelah provisioning/build disetujui:

```bash
docker compose up -d --build
docker compose exec backend npx prisma migrate deploy
```

Tidak ada seed/reset otomatis dalam petunjuk ini. `docker compose down -v` menghapus volume dan **bukan** langkah maintenance/restart yang aman. Backup/restore dan pemulihan harus dirancang terhadap database/volume tujuan yang telah diverifikasi; jangan menguji restore di database operasional.

## Environment dan produksi

Periksa nama opsi dari contoh konfigurasi tanpa mencetak isinya: `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `PORT`, `NODE_ENV`, `VITE_API_URL`. Gunakan secret kuat yang dikelola privat, origin frontend sesuai deployment, reverse proxy HTTPS, serta penyimpanan upload privat yang dipersistenkan dan dicadangkan bersama database. Jangan mengekspos mode demo/trust atau Vite dev sebagai production.

## Verifikasi terpisah

`GET /health` hanya pemeriksaan HTTP dasar; verifikasi akses database terautentikasi dan source frontend secara terpisah. Runner [backend isolated dan frontend](../README.md#pengujian-saat-ini) bukan bukti provisioning berhasil. Tes integrasi/browser dapat menulis fixture; perlu target terisolasi dan izin tersendiri. Tidak ada hasil tes/deployment yang diklaim oleh dokumen ini.

Cleanup alur inti tidak menghapus schema/history atau membuka kunci invoice/payment/upah lama. Lihat [CODE-CLEANUP](CODE-CLEANUP.md).
