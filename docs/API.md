# SCMU — Peta API aktif

Peta mount statis dari [server.js](../backend/server.js), bukan katalog seluruh endpoint historis. Base URL API: `/api`. [Alur saat ini](CURRENT-WORKFLOW.md) tetap menjadi panduan produk. Tidak semua mount adalah layar mandiri.

## Mount yang dipertahankan

| Prefix | Fungsi |
| --- | --- |
| `/api/auth` | Autentikasi |
| `/api/bl-register` | B/L, workspace, dokumen/PL, Bonrate, biaya dan histori |
| `/api/journeys` | Pengiriman kapal, dokumen bersama, Bonrate dan rekap B/L |
| `/api/bl-imports` | Pembacaan dan peninjauan unggahan B/L |
| `/api/operations` | Packing List, kepala/rekap dan keluaran voyage |
| `/api/jpt-tariffs` | Rute/tarif pengiriman yang masih dipakai pricing |
| `/api/operating-cost-types` | Jenis biaya operasional |
| `/api/routes`, `/api/goods` | Identitas rute/barang yang dipakai alur/selector |
| `/api/fleet`, `/api/drivers` | Kendaraan dan sopir |
| `/api/vessels`, `/api/companies` | Identitas kapal/voyage dan pihak terkait |
| `/api/users` | Pengelolaan pengguna sesuai otorisasi |

`GET /health` berada di luar base `/api`. `/api/portal` mengembalikan 404; bukan portal pelanggan aktif. Semua mount operasional sesudah auth dilindungi autentikasi dan pembatasan hak di router. Tidak ada direktori `/uploads` publik.

## Jalur inti yang ditelusuri

Lihat [router B/L](../backend/src/routes/blRegister.js), [router pengiriman](../backend/src/routes/journeys.js), dan [router dispatch](../backend/src/routes/driverDispatch.js) untuk payload/validasi terkini. Contoh pola yang dipertahankan:

- `/api/bl-register/:id/workspace`: baca/ubah workspace B/L.
- `POST /api/bl-register/:id/packing-import/automatic`: nama endpoint kompatibilitas; unggah multipart `file` dan `version`, simpan sumber privat dan baca rincian PL **tanpa pencocokan dengan B/L**. Respons `{fileId, version, document: {status, issues, containers}}`; status `READY`, `PARTIAL`, atau `UNREADABLE`. GET B/L mengembalikan dokumen server-owned datar pada `registerData.partnerPackingDocument`, termasuk `sourceFileId`, `sourceHash`, `detailsHash`, `groups`, `containers`, `sourceHeader`, serta status pembacaan. Data B/L/manual tidak ditimpa.
- `POST /api/bl-register/:id/packing-import/:fileId/automatic`: baca ulang eksplisit file sumber tersimpan dengan `{version}`. Membuka nama file tidak memicu parser. Sumber lama tidak dikonversi di latar belakang; metadata pencocokan historis tetap disimpan tetapi bukan sumber rincian baru. Refresh setelah commit memakai GET saja, tidak mengulang unggah/mutasi.
- `DELETE /api/bl-register/:id/files/:fileId`: lepas lampiran PL terpilih memakai `{version, reason}`; alasan wajib dan maksimal 2000 karakter. Respons memuat versi baru, array lampiran `data` dan efek pembersihan. Sumber aktif diarsipkan dalam riwayat pelepasan dengan referensi berkas yang dilindungi purge; data B/L/manual, lampiran lain dan snapshot terbit tidak dihapus. GET B/L sesudah commit harus membuktikan file dan penunjuk sumber aktif sudah tidak ada; kegagalan refresh bukan alasan mengulang DELETE otomatis.
- `POST /api/operations/voyage-packing/preview` dan `POST /api/operations/voyage-packing`: `outputScope: BILL` memilih tepat satu B/L untuk PL tersendiri; `VOYAGE` (default) membentuk gabungan kapal. Sumber PL independen dari ringkasan B/L. Pratinjau parsial diberi `draft: true`; publikasi final ditolak sebelum rendering atau penulisan berkas. Endpoint publikasi membaca ulang versi, anggota pengiriman dan integritas sumber dalam transaksi.
- PL mitra opsional: tanpa lampiran atau metadata sumber mitra aktif, rincian memakai B/L/manual. Lampiran mitra yang belum dibaca membutuhkan pembacaan eksplisit; sumber PARTIAL/UNREADABLE atau metadata rusak tidak diganti dengan fallback. Gabungan dapat berisi kedua jenis sumber; `record.sourceDocument` menandai rincian mitra yang tidak boleh ditimpa klien. `sourceFirst` agregat bukan penentu editabilitas setiap record. Kelompok manual terkonfirmasi memakai bukti tersimpan; koreksi rincian kelompok tersebut dilakukan pada sumber manual.
- `/api/bl-register/:id/driver-operations/works`: simpan pekerjaan Bonrate B/L; koreksi memakai `/:workId` dan versi yang sesuai.
- `/api/bl-register/:id/operational-costs`: pencatatan biaya operasional B/L, bukan pembayaran.
- `POST /api/bl-register/:id/driver-operations/works/:workId/print` dan `POST /api/journeys/:id/driver-operations/works/:workId/print`: cetak Bonrate dari data tersimpan terbaru, body `{version, paperColor}` dengan `PINK`, `WHITE`, atau `LIGHT_BLUE`. Respons bytes `application/pdf` dengan nama unduhan dan cache `private, no-store`; tidak membuat snapshot terbit, audit mutasi, charge, transaksi atau kenaikan versi.
- `POST .../driver-operations/works/:workId/dispatch`: penerbitan lama dipensiunkan dan ditolak dengan `410`; gunakan `/print` untuk Bonrate pascapengiriman. Penolakan tidak membuat snapshot atau transaksi.
- `/api/journeys/:id/driver-operations/works/:workId/dispatches`: daftar snapshot terbit; `/:dispatchId/pdf` mengambil PDF snapshot.

Nama historis `driver-bons` bukan kontrak pekerjaan pascapengiriman. Pembacaan catatan lama tetap tersedia, tetapi estimasi dan mutasinya dipensiunkan. Gunakan `driver-operations/works` untuk pencatatan aktif; jangan memindahkan payload dari API lama.

## Mutasi dan kompatibilitas

`DELETE /api/jpt-tariffs/:id` dengan `{version}` menghapus permanen master tarif **Rute pengiriman** (selain kategori `OPERATING_COST` dan `DRIVER_BON`), termasuk tarif lama yang sudah nonaktif. Respons sukses `{id, deleted:true}`; GET daftar berikutnya tidak lagi memuat ID tersebut. Snapshot transaksi/keuangan serta master rute terkait tidak ikut dihapus. Versi usang atau relasi database yang menghalangi penghapusan menghasilkan `409`, tanpa fallback penonaktifan untuk tarif rute pengiriman. Penghapusan ulang ID yang sudah tidak ada menghasilkan `404`. Katalog upah tetap menolak mutasi; kontrak biaya operasional tidak berubah. Bila respons DELETE tidak pasti, UI menyimpan penjagaan operasi per pengguna sepanjang sesi browser, mengunci mutasi, dan memakai GET daftar lengkap untuk pemulihan, bukan mengulang DELETE otomatis. Baris yang masih ada tidak membuktikan DELETE gagal: server mungkin belum selesai. Kunci baru dilepas setelah receipt definitif atau pembacaan lengkap membuktikan ID tidak ada; bila ID tetap ada, operator perlu memeriksa penyelesaian di server, bukan mencoba hapus ulang.

Hak staff, versi optimistis, ownership sumber/kontainer, lifecycle, serta invoice/payment/wage locks historis tetap diperiksa. Bonrate baru memakai tujuan ekonomi server `OPERATIONAL_EXPENSE` dan `expenseSnapshot` dari tarif `OPERATING_COST`; klien tidak menetapkan tujuan ekonomi atau harga otoritatif. Simpan menyinkronkan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Harga belum tersedia/ambigu tetap belum dihargai dan tidak memakai fallback tarif jual/upah. Preview dapat mengembalikan alias kompatibilitas `wageSnapshot`, tetapi penyimpanan baru memakai `expenseSnapshot`, bukan snapshot upah. Catatan historis `COMPANY_REVENUE`/`revenueSnapshot` tetap pendapatan terpisah; snapshot upah lama dan data tanpa penanda tidak dikonversi otomatis. Lampiran opsional bukan bypass validasi serah terima atau izin cetak.

Penghapusan permanen pengiriman memakai `GET /api/journeys/:id/purge-context` dan `DELETE /api/journeys/:id/permanent`; lihat [payload dan pemeriksaan purge](SHIPMENT-TRASH.md#kontrak-backend-penghapusan-permanen-source-saat-ini). DELETE yang berhasil mengembalikan `{id, deleted:true}`, bukan bukti disk sudah bersih. Penghapusan graf record tidak menjamin penghapusan byte: bila worker memeriksa intent berkas purge bertanda `REFERENCE_CREATION_NOT_COORDINATED`, hasil internalnya `{cleanupPending:true, cleanupDeferred:'REFERENCE_CREATION_NOT_COORDINATED'}` tanpa `unlink`; polling biasa melewati task bertanda tersebut. Cleanup lampiran/impor biasa tanpa marker tetap berjalan sesudah pemeriksaan referensi.

API direktur, pajak, payroll, RFQ, job offer dan invoice lama **bukan fitur aktif**. Sebagian kompatibilitas dapat berupa fungsi/endpoint yang menolak operasi pensiun; sebagian sudah tidak di-mount dan tidak boleh dianggap tersedia. Jangan memanggil submit/verify/quota sebagai tahap wajib. Keberadaan model Prisma/relasi historis tidak membuktikan API aktif.

Tidak ada klaim WebSocket/live tracking dalam alur inti ini. Pengujian dan batas database: [README](../README.md#pengujian-saat-ini); dependensi historis: [CODE-CLEANUP](CODE-CLEANUP.md).
