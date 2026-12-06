# Demo internal SCMU

Panduan aktif: [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md). Tidak ada daftar kredensial dalam panduan; gunakan akses internal dari pengelola.

## Restart layanan saja

Dari root proyek Windows:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-demo.ps1 -RuntimeOnly
```

Tambahkan `-PostgresBin` sesuai lokasi PostgreSQL lokal bila diperlukan. UI: http://localhost:5173; API: http://localhost:5000/health.

`-RuntimeOnly` menggunakan cluster `.demo/postgres` yang **sudah berjalan** di loopback port 55432 dan secret yang sudah ada. Dependensi backend/frontend dan Prisma Client harus tersedia. Launcher memeriksa prasyarat dan kepemilikan proses/port sebelum mengganti layanan; proses yang tidak dapat diverifikasi ditolak. Frontend dijalankan sebagai Vite development dari source. Tidak ada install, generate, migrate, seed, build, inisialisasi/start cluster atau rotasi secret. Bila cluster mati atau prasyarat hilang, jangan beralih diam-diam ke provisioning.

Transisi dari launcher normal ke `-RuntimeOnly` dapat ditolak meskipun PID tercatat dan port tampak milik demo: jalur normal dapat menyimpan command line dengan entrypoint relatif, sedangkan runtime-only memerlukan entrypoint absolut proyek yang cocok (backend `server.js` dan frontend Vite). Ketidakcocokan tracked entrypoint gagal tertutup dengan `RuntimeOnly refuses an unverified tracked process; stop your own service separately.` Semua owner diperiksa sebelum layanan dihentikan. Ini bukan alasan melemahkan pemeriksaan, membunuh proses berdasarkan port saja, atau beralih ke provisioning; penghentian proses lama harus diverifikasi dan diotorisasi terpisah. Lihat [source launcher](../scripts/start-demo.ps1).

## Setup bukan restart

`start-demo.ps1 -SkipSeed` menjalankan jalur setup normal: menyiapkan/menyalakan cluster bila perlu, memasang dependensi bila belum tersedia, Prisma generate, migrate deploy, dan build frontend. Ia hanya melewati seed; frontend normal memakai preview build. Tanpa `-SkipSeed`, jalur normal dapat menjalankan seed. Kedua jalur hanya untuk provisioning/update eksplisit dengan database tujuan dan backup yang sudah diperiksa.

Menghentikan seluruh demo memakai `scripts/stop-demo.ps1` juga menghentikan database; runtime-only tidak menyalakan ulang cluster itu. Periksa cakupan penghentian terlebih dahulu, dan minta izin penyiapan/start database terpisah jika dibutuhkan. Jangan cetak secret atau menyalin `.env` antar lingkungan.

## Urutan demonstrasi

1. Buka Pengiriman, buat manual atau impor B/L dan periksa sumber.
2. Lengkapi B/L, kontainer dan Packing List pada lingkup yang tepat.
3. Catat serah terima aktual per penerima pada satu pekerjaan Bonrate; bukti opsional.
4. Pilih INTERNAL/EXTERNAL secara eksplisit, lengkapi identitas dan dasar harga, lalu simpan.
5. Cetak Surat Jalan Mobil dari data tersimpan terbaru; cetak ulang bukan transaksi baru dan tidak menulis ulang PDF historis.

Nilai Bonrate baru merupakan `OPERATIONAL_EXPENSE` dengan `expenseSnapshot` server dari tarif `OPERATING_COST`; simpan menyinkronkan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Harga belum tersedia/ambigu tetap belum dihargai tanpa fallback tarif jual/upah. Catatan historis `COMPANY_REVENUE`/`revenueSnapshot` tetap pendapatan terpisah; snapshot upah lama dan data tanpa penanda tidak dikonversi otomatis. Tidak ada demo persetujuan direktur, kuota, payroll, RFQ/job offer atau invoice aktif. Histori dan kunci transaksi lama tetap dipertahankan.

## Pemeriksaan

Gunakan [perintah pengujian README](../README.md#pengujian-saat-ini). Health HTTP bukan bukti akses database/autentikasi. Tes browser/live menulis fixture dan perlu demo terisolasi serta izin terpisah. Dokumen ini tidak melaporkan hasil eksekusi.
