# Audit cleanup kode: alur inti

## Tujuan dan bukti

Pertahankan **Pengiriman/impor → B/L/kontainer → serah terima → Bonrate → Surat Jalan Mobil**. Dokumen ini adalah peta statis cleanup, bukan hasil tes runtime atau laporan jumlah akhir file yang dihapus. Sumber otoritatif: [App.jsx](../frontend/src/App.jsx), [Sidebar.jsx](../frontend/src/components/Layout/Sidebar.jsx), [server.js](../backend/server.js), router yang di-mount serta layanan simpan/cetak. Worker lain dapat mengubah daftar file selama cleanup; jangan mengambil angka dari snapshot audit sementara.

## Dipertahankan

| Area | Alasan/dependensi |
| --- | --- |
| Pengiriman dan impor | ShippingJourney, identitas kapal/voyage, file sumber dan pembacaan B/L tetap menjadi pintu masuk |
| B/L dan kontainer | SeaBill, registerData, kepemilikan sumber, versi dan relasi kontainer menopang Bonrate serta PL |
| Packing List dan rekap | Sumber mitra, rincian/hasil lapangan, snapshot cetak, ekspor dan dokumen bersama tetap pada lingkup yang benar |
| Serah terima, Bonrate, PDF | Catat pekerjaan pascapengiriman; bukti opsional; cetak data tersimpan terbaru tanpa mutasi; PDF historis tetap asli |
| Master identitas | Perusahaan, kapal/voyage, jenis barang, sopir/kendaraan dan rute dipakai impor, selector/editor dan histori; hilangnya halaman mandiri bukan alasan menghapus API/model bersama |
| JobOrder dan Shipment internal | B/L masih membuat/merujuk job dan referensi shipment; JobOrder bukan layar job offer aktif |
| JobCharge dan relasi finansial lama | Pendapatan perusahaan dan biaya operasional tetap terpisah; invoice/payment/wage locks historis tetap membatasi koreksi |
| Auth, pengguna, pengaturan, audit | Hak staff, isolasi akses, versi, lifecycle/arsip/Sampah dan jejak perubahan bukan fitur dormant |
| File privat/purge dan canonical digest | Kepemilikan file, snapshot tersimpan dan fingerprint historis harus tetap benar tanpa ketergantungan alur persetujuan direktur |

## Dipensiunkan sebagai alur produk

Tidak ada layar aktif direktur/persetujuan, pajak, payroll, RFQ, job offer atau invoice pada App. Modul frontend/backend yang tidak terjangkau alur inti dapat dihapus setelah graph import dan mount diperiksa. Schema enum, relasi lama atau nama tes bukan alasan mempertahankan layar dormant.

API lama yang tidak lagi di-mount **bukan API aktif**. Stub kompatibilitas yang dipertahankan harus inert/menolak mutasi pensiun, bukan memanggil API lama atau membuat biaya/pembayaran. Pengajuan/verifikasi pekerjaan dan persetujuan jatah bukan tahap alur Bonrate baru. Jangan menjadikan `/api/director`, `/api/jpt` atau endpoint invoice lama sebagai petunjuk operasional.

## Kontrak yang tidak boleh berubah

Dasar kontrak finansial: [driverOperations.js](../backend/src/services/driverOperations.js) menetapkan tujuan baru dan memilih field snapshot menurut tujuan yang tersimpan; [driverDeliveriesModel.mjs](../frontend/src/pages/BL/driverDeliveriesModel.mjs) memakai default yang sama. [bonrateOperationalExpense.test.js](../backend/test/bonrateOperationalExpense.test.js) menguji preview/simpan/muat ulang, satu COST, snapshot server-owned dan batas finansial. Nama tes revenue lama bukan bukti bahwa Bonrate baru menghasilkan pendapatan.

- Bonrate baru ditandai server `OPERATIONAL_EXPENSE`; `expenseSnapshot` dihitung dari tarif `OPERATING_COST` dan menyinkronkan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Harga belum tersedia/ambigu tetap belum dihargai, bukan nol atau fallback tarif jual/upah. Catatan historis `COMPANY_REVENUE` tetap memakai `revenueSnapshot` sebagai pendapatan terpisah; snapshot upah lama dan data tanpa penanda tidak dikonversi otomatis.
- Banyak kontainer/penerima/file dalam satu pekerjaan tidak menggandakan nilai; pekerjaan lintas B/L tidak membebankan jumlah penuh ke setiap B/L.
- INTERNAL harus memilih master karyawan internal dan kendaraan OWN yang memenuhi syarat; EXTERNAL adalah trucking luar dan boleh diisi manual tanpa perusahaan vendor; tidak menebak klasifikasi atau membuat master otomatis.
- Lampiran opsional; simpan lalu cetak langsung tanpa director/quota/payroll. Validasi sumber, lifecycle dan immutable-print tetap berlaku.
- Biaya operasional dicatat pada B/L; konsolidasi kapal baca saja. Status penyimpanan `APPROVED` internal bukan bukti persetujuan manusia atau pembayaran.
- Snapshot pajak lama, kunci upah/invoice/pembayaran serta PDF tersimpan dipertahankan. Perubahan pricing baru tidak menulis ulang semua data historis.

## Tidak ada penghapusan database

Cleanup kode tidak menghapus tabel, model schema, transaksi, file upload, PDF atau histori. Jangan reset, seed ulang, drop database, atau menjalankan migrasi untuk menyamarkan dependensi yang belum dipahami. Migrasi yang sudah ada di worktree adalah pekerjaan terpisah; tidak otomatis diotorisasi oleh cleanup ini.

Fitur Hapus permanen di Sampah adalah tindakan terpisah dengan pemeriksaan referensi dan konfirmasi eksplisit. Graf record yang lolos dapat dihapus, tetapi intent berkas purge bertanda `REFERENCE_CREATION_NOT_COORDINATED` tetap ditunda tanpa `unlink`; ini bukan bukti ruang disk sudah direklamasi. Cleanup lampiran/impor biasa tanpa marker tetap mengikuti pemeriksaan referensi dan retry. Detail: [kontrak purge](SHIPMENT-TRASH.md#kontrak-backend-penghapusan-permanen-source-saat-ini).

## Batas referensi eksternal

- Entry aplikasi memakai aset/logo lokal dan font sistem; tidak memuat Google Fonts atau kode dari CDN/repository luar.
- Workflow GitHub Actions yang mengambil action eksternal dihapus. Pengganti pemeriksaan lokal: `node scripts/verify-local.cjs`, dengan dependensi yang sudah terpasang. Perintah ini tidak memasang paket, membuat database, menjalankan seed, build atau deployment.
- Git remote proyek tidak diubah. React, Prisma, pustaka npm, lisensi/metadata pendanaan dan image container normal bukan kode alur bisnis dari repository asing; dependensi tersebut tetap diperlukan. Instalasi paket/image masih memerlukan sumber paket atau cache lokal.
- Dockerfile memakai Node 24 untuk menyamai kontrak engine backend; perubahan konfigurasi bukan bukti image sudah dibangun atau deployment Docker sudah diuji.

## Verifikasi dan operasi

[README](../README.md#pengujian-saat-ini) mencantumkan runner backend isolated serta tes frontend. Regresi perlu mencakup penolakan API pensiun, tidak adanya director/payment side effect, ownership/sumber, pendapatan vs biaya, identitas INTERNAL/EXTERNAL, multi-kontainer, optional evidence dan immutable PDF. Nama tes lama boleh tetap menguji keamanan historis; jangan menghapus assert hanya karena nama modulnya pensiun.

[Demo](DEMO.md) membedakan `-RuntimeOnly` dari provisioning `-SkipSeed`. Audit dokumentasi ini tidak menjalankan aplikasi, migrasi, build, restart atau suite aplikasi dan tidak menyatakan jumlah/lulus tes. Hasil akhir harus diverifikasi pada worktree gabungan oleh pemilik pengujian.

## Dokumen lama

Panduan aktif: [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md), [API](API.md), [ARCHITECTURE](ARCHITECTURE.md), [DEMO](DEMO.md), [DEPLOYMENT](DEPLOYMENT.md), serta panduan ringkas B/L/Bonrate yang menautkannya.

Laporan teknis lama yang berlabel **HISTORIS** disimpan sebagai konteks implementasi, bukan instruksi menjalankan menu/API lama atau bukti tes checkout ini. Salinan byte README dan docs sebelum penyuntingan disimpan di scratch lokal, bukan di Git; arsip itu mungkin memuat kredensial dokumentasi lama dan tidak boleh dipublikasikan.
