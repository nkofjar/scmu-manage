# SCMU Management System

<img src="frontend/public/scmu-logo.svg" width="96" height="96" alt="Logo SCMU" />

Register logistik SCMU berbasis React/Vite, Express, Prisma, dan PostgreSQL.
Alur aktif: **Pengiriman/impor → B/L dan kontainer → serah terima → Bonrate → Surat Jalan Mobil**.

- [Panduan kerja saat ini](docs/CURRENT-WORKFLOW.md)
- [Audit cleanup dan dependensi yang dipertahankan](docs/CODE-CLEANUP.md)
- [Demo dan batas restart/provisioning](docs/DEMO.md)
- [Peta API aktif](docs/API.md) · [Arsitektur](docs/ARCHITECTURE.md) · [Instalasi/deployment](docs/DEPLOYMENT.md)

## Restart demo yang sudah tersedia (Windows)

Dari root proyek:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1 -RuntimeOnly
```

Jika lokasi PostgreSQL belum tersedia bagi launcher, tambahkan `-PostgresBin "C:\Program Files\PostgreSQL\14\bin"` sesuai instalasi lokal.

Mode ini memerlukan cluster demo yang **sudah berjalan** pada loopback port **55432**, dependensi, Prisma Client, dan secret demo yang sudah tersedia. Prasyarat yang hilang menyebabkan penolakan, bukan provisioning otomatis. Hanya proses layanan demo yang dapat diverifikasi milik proyek yang boleh diganti. Frontend memakai **Vite dev dari source**, bukan preview hasil build lama.

- UI: http://localhost:5173
- Health API: http://localhost:5000/health

`-RuntimeOnly` tidak memasang dependensi, generate Prisma, migrate, seed, build, membuat/menyalakan cluster, atau mengganti secret. Health HTTP tidak membuktikan seluruh alur autentikasi/database sudah lulus.

**Bukan restart rutin:** `start-demo.ps1 -SkipSeed` tetap menjalankan jalur setup: instalasi dependensi bila perlu, Prisma generate, migrate deploy, dan build frontend; hanya seed yang dilewati. Jalur normal tanpa `-SkipSeed` juga dapat menjalankan seed. Gunakan hanya ketika provisioning/update database memang disetujui. Cleanup kode bukan izin migrasi atau seed.

Akun dan kredensial tidak dicantumkan di dokumentasi; gunakan akses internal yang diberikan pengelola.

## Alur dan batas produk

| Area aktif | Kegunaan |
| --- | --- |
| Pengiriman | Buat manual/impor dokumen, kapal/voyage, B/L dan kontainer, pencarian, arsip/Sampah dan riwayat |
| Dokumen & Packing List | Lampiran privat, sumber mitra, rincian/cetak PL dan rekap sesuai lingkup B/L atau pengiriman |
| Bonrate | Catat pekerjaan yang sudah dilakukan dan serah terima per penerima; simpan lalu cetak Surat Jalan Mobil |
| Master Data | Rute pengiriman, jenis biaya operasional, kendaraan & sopir; identitas kapal/pihak/barang tetap dipakai alur terkait |
| Administrasi | Dashboard, pengguna, pengaturan dan pilihan bahasa Indonesia/English |

Nilai Bonrate baru adalah **biaya operasional** (`economicPurpose: OPERATIONAL_EXPENSE`), dengan `expenseSnapshot` yang dihitung server dari tarif `OPERATING_COST`. Simpan menyinkronkan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Harga belum tersedia/ambigu tetap belum dihargai, bukan nol; tarif jual/upah bukan fallback biaya. Biaya operasional dicatat pada B/L, sedangkan pengiriman merupakan konsolidasi baca saja. Catatan historis `COMPANY_REVENUE`/`revenueSnapshot` tetap menjadi pendapatan terpisah; snapshot upah lama dan data tanpa penanda tidak ditafsirkan ulang atau dikonversi otomatis.

Tidak ada layar aktif direktur, pajak, payroll, RFQ, job offer, atau invoice. `JobOrder` masih merupakan dependensi internal. Skema, relasi historis, penguncian upah/invoice/pembayaran lama dan PDF tersimpan tidak dihapus. Tidak ada tahap pengajuan/verifikasi/jatah direktur yang menjadi syarat cetak Bonrate pascapengiriman; lampiran serah terima opsional.

Penghapusan permanen pengiriman di Sampah menghapus graf record yang lolos pemeriksaan, bukan langsung membersihkan disk. Intent berkas purge ditunda dengan `REFERENCE_CREATION_NOT_COORDINATED` sampai writer referensi berbagi koordinasi yang aman; cleanup lampiran/impor biasa tanpa marker tetap berjalan. Lihat [kontrak purge](docs/SHIPMENT-TRASH.md#kontrak-backend-penghapusan-permanen-source-saat-ini).

## Pengujian saat ini

Pemeriksaan gabungan lokal (dependensi harus sudah tersedia): `node scripts/verify-local.cjs`.
Pemeriksaan tidak bergantung pada GitHub Actions. UI memakai font sistem dan aset lokal, tanpa Google Fonts/CDN. Git remote proyek, paket npm dan lisensi dependensi tetap dipertahankan; instalasi paket/image bukan mode offline otomatis.

Dari root proyek:

```powershell
node scripts/test-backend-isolated.cjs
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run test:scope
npm.cmd --prefix frontend run test:documents
```

Runner backend membaca daftar unit/contract dari `backend/package.json`, memblokir akses environment-file dan database bersama. Jangan menggantinya dengan wildcard seluruh `backend/test` atau `npm test` backend terhadap lingkungan operasional. Runner isolated bukan uji integrasi database; integrasi yang memerlukan database tidak dibuktikan olehnya.

Pengujian browser/live dapat menulis fixture dan memerlukan demo terisolasi serta izin tersendiri; bukan pemeriksaan baca-saja atau bagian restart. Nama tes/perintah lama yang menyebut wages/director dapat menguji kompatibilitas atau penolakan fitur, bukan menandakan layar itu aktif. Hasil dan jumlah tes harus berasal dari eksekusi checkout terkini; dokumen ini tidak menyatakan suite sudah lulus.

## Instalasi baru / update eksplisit

Prasyarat development: Node.js **22.13+ pada seri 22 atau 24+**, npm, PostgreSQL yang kompatibel. Demo Windows menggunakan utilitas `pg_ctl`, `initdb`, dan `psql`; Docker Compose memakai PostgreSQL 15.

Instalasi, generate, migrasi, seed dan build adalah **provisioning/update**, bukan restart. Sebelumnya tentukan database tujuan, backup dan izin perubahan. Jangan menimpa `.env` yang sudah ada atau menjalankan seed pada data operasional.

### Manual development

Pada checkout baru, salin `.env.example` masing-masing aplikasi hanya jika file tujuan belum ada, lalu konfigurasi secara privat. Dengan database tujuan yang telah disetujui:

```bash
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Di terminal lain:

```bash
cd frontend
npm ci
npm run dev
```

Backend default port 5000, frontend development 5173. Seed tidak diperlukan untuk restart dan tidak disertakan di atas.

### Docker Compose

Konfigurasi root `.env` secara privat dari contoh jika belum ada, lalu untuk provisioning yang disetujui:

```bash
docker compose up -d --build
docker compose exec backend npx prisma migrate deploy
```

UI Compose: http://localhost:3000; API: http://localhost:5000. Jangan menjalankan seed otomatis hanya untuk memperoleh akun. Lihat [deployment](docs/DEPLOYMENT.md).

## Struktur

```text
backend/    Express API, Prisma schema, layanan dan unit/contract tests
frontend/   React/Vite, halaman alur aktif dan tes antarmuka
scripts/    Launcher, runner isolated dan tes integrasi/browser
shared/     Kontrak lintas frontend/backend
docs/       Panduan aktif serta referensi historis berlabel
```

Dokumen berlabel **HISTORIS** menyimpan konteks implementasi lama, bukan menu/API/prosedur yang boleh diasumsikan aktif. Mulai dari [CURRENT-WORKFLOW](docs/CURRENT-WORKFLOW.md) dan [CODE-CLEANUP](docs/CODE-CLEANUP.md).
