> **HISTORIS — bukan panduan operasional saat ini.** Dokumen ini merekam implementasi/pengujian terdahulu; nama menu, API, aturan direktur/jatah/payroll, perintah setup dan hasil tes di bawah tidak membuktikan fitur aktif atau hasil checkout sekarang. Jangan jalankan prosedur/migrasi/seed/tes live dari catatan ini tanpa verifikasi dan izin terpisah. Gunakan [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md), [CODE-CLEANUP](CODE-CLEANUP.md), dan [README](../README.md). Restart rutin menggunakan runtime-only, bukan SkipSeed.

# Hapus pengiriman dan Sampah

## Kontrak backend penghapusan permanen (source saat ini)

Bagian ini memperbarui kontrak backend; bagian historis di bawah tidak mengesahkan deployment atau penghapusan data nyata.

- `GET /api/journeys/:id/purge-context` → `{id,version,canPurge,summary:{bills,containers,documents},blockers}`. `documents` menghitung basename fisik unik termasuk arsip JSON; `containers` menjumlah baris kontainer semua B/L, termasuk B/L yang telah lebih dahulu masuk Sampah.
- `DELETE /api/journeys/:id/permanent` dengan JSON `{version,confirmed:true}` → `{id,deleted:true}`. Versi harus integer JSON positif, bukan string; konfirmasi harus boolean `true`. Hanya `ADMIN`/`SUPER_ADMIN`; target dan semua B/L harus di Sampah. Tidak ada empty-trash otomatis, backup, soft-delete fallback, atau retry POST/DELETE dari UI tanpa persetujuan baru.
- Konteks dan mutasi memakai helper transaksi Prisma `Serializable` yang ada. Mutasi mengulang seluruh preflight; reservasi versi parent dan penghapusan B/L membandingkan versi. Setiap kegagalan membatalkan graf, audit, dan antrean dalam satu transaksi. Missing/malformed/wrong-owner roots ditolak, bukan dilewati. `403` untuk peran, `404` untuk parent tidak ada, `409` untuk konflik/ketergantungan, `422` untuk payload.
- Safeguard permanen lebih ketat dari soft trash: semua invoice termasuk CANCELLED; pembayaran langsung maupun child charge lintas job; payroll snapshot, bon dibayar dan semua recap termasuk void; approval historis melalui job/entity/payload/snapshot/result; quotation/POD/processed shipment; job bersama di luar journey; Packing List/header/source/cargo dan dokumen/shipment bersama menahan penghapusan. Charge tercatat yang tidak direferensikan boleh dihapus terlepas status, tetapi metadata charge-ID dan source identity tetap wajib valid.
- Preflight juga memeriksa charge eksternal tanpa filter status (`OPS_WORK:<id>`, snapshot work/bill/journey dan payroll workIds), JSON journey/B/L/revision di luar target, serta sesi impor yang menyimpan root/file/work/delivery ID. Sesi impor tidak dihapus hanya karena filename sama: referensi ID menahan purge; referensi filename tetap melindungi byte.
- Graf milik target (B/L, revision, aliases, cargo, Packing List/items/source edges/header, unlinked charge, operation, JobDocument, tracking, Shipment, JourneyFile, ShippingJourney, JobOrder) dihapus. Master company/driver/vehicle/vessel/voyage, file atau job di luar target tidak dihapus. Audit permanen `JOURNEY_PERMANENTLY_DELETED` tetap tersimpan; inline archived PDF milik target ikut hilang dan bukan fallback pemulihan.

### Batas cleanup fisik yang disengaja

Tidak ada raw filesystem deletion pada layanan purge. Intent `DocumentFilePurge` untuk basename milik target disimpan atomik; filename yang masih ada di JSON/history dipertahankan dan task lama untuk filename tersebut dibatalkan atomik. Worker juga memeriksa ulang referensi relasional dan JSON (journey, B/L, revision, charge, approval, session, activity log), termasuk bila task dibuat sebelum implementasi ini.

**Cleanup disk untuk penghapusan permanen journey ditunda secara konservatif, bukan untuk seluruh workflow.** Purge memasang `lastError:'REFERENCE_CREATION_NOT_COORDINATED'` secara eksplisit pada create dan update intent; task lama yang masuk cakupan purge ditandai ulang dan `requestedAt` diperbarui. Writer pembuat alias/referensi JSON belum berbagi protokol filename-lock/reservation dengan worker; transaksi database serializable tidak membuat `unlink` dapat di-rollback. Worker tidak memanggil unlink untuk task bertanda tersebut meskipun snapshot tampak eksklusif: intent tetap ada dan hasilnya `{cleanupPending:true,cleanupDeferred:'REFERENCE_CREATION_NOT_COORDINATED'}`. Kegagalan pemeriksaan referensi dan requeue penghapusan lampiran biasa tidak menghapus marker. Referensi yang diketahui membatalkan intent dengan `{cleanupPending:false,sharedFileRetained:true}`, termasuk task lama yang hanya dilindungi JSON. Record graf benar-benar dihapus permanen, tetapi byte eksklusif purge belum direklamasi. Jangan mengklaim disk purge sudah bersih sampai koordinasi seluruh reference writer diterapkan dan diuji terpisah.

Task cleanup lampiran/impor biasa tanpa marker tetap mengikuti workflow sebelumnya: setelah pemeriksaan akhir referensi relasional **dan JSON**, worker melakukan `unlink`, menganggap `ENOENT` sudah selesai, lalu menghapus task. Kegagalan lain mempertahankan task untuk retry. Perlindungan JSON ditambahkan tanpa menonaktifkan reclaim disk workflow lama; ini tidak mengklaim race filesystem workflow lama sudah diselesaikan.

Pemeriksaan JSON bersifat konservatif dan membaca seluruh JSON historis terkait (tidak truncate/take); data besar bisa memerlukan optimisasi indeks referensi tersendiri. Referensi ID exact-string dan basename server-owned diperiksa; format referensi masa depan harus ditambahkan ke kontrak. PDF base64 tidak diperlakukan sebagai path. Tidak ada uji DB nyata, migrasi, build, restart, atau penghapusan file nyata pada verifikasi ini.

### Verifikasi terisolasi

`node --require ./scripts/helpers/isolated-backend-preload.cjs --test backend/test/shipmentPurge.test.js backend/test/shipmentDocuments.test.js`

Tes memakai adapter sintetis yang menghormati include/select, rollback snapshot, dan server HTTP loopback dengan Prisma bersama diblokir preload. RED diamati untuk endpoint/layanan belum ada, approval/shared header, arsip JSON, race child finance, external source-key/descendant references, task cleanup lama dan worker JSON. GREEN menguji hasil kontrak, penolakan tanpa write, rollback kegagalan akhir dan defer disk. Koreksi scope cleanup juga diamati RED→GREEN untuk unlink task biasa, marker create/update purge dan ketahanan marker saat scan gagal; regresi menguji requeue biasa, ENOENT dan retry EACCES dengan unlink di-stub. Ini bukan bukti concurrency PostgreSQL nyata atau runtime deployment. Parent mendaftarkan `shipmentPurge.test.js` pada `pretest` dan `test:purge`; tidak perlu migrasi/registrasi route tambahan selain router journey yang sudah ada.

Pada **Pengiriman**, tekan **Hapus** di baris yang salah input atau duplikat. Modal menampilkan jumlah dokumen, kontainer, Packing List terhubung, bonrate, invoice, biaya/pendapatan, pembayaran, dan pengajuan direktur. Isi alasan, periksa keterkaitan, centang konfirmasi, lalu tekan **Pindahkan ke Sampah**.

Hapus pengiriman memindahkan seluruh catatan ke Sampah. Hapus lampiran hanya menghapus file pada satu pengiriman. Arsipkan digunakan untuk menyimpan pengiriman yang benar tetapi sudah tidak aktif. Ketiga tindakan ini berbeda.

## Pengiriman yang belum dapat dihapus

Penghapusan tertahan jika masih ada invoice aktif, biaya/pendapatan berstatus diajukan/disetujui, pembayaran tercatat, pengajuan direktur diajukan/disetujui, atau bonrate yang ditugaskan/diproses/selesai/dibayar. Catatan tagihan berstatus dibayar, job ditutup/dibatalkan, release barang dikonfirmasi, dan job lama yang dipakai beberapa B/L juga memerlukan pemeriksaan. Modal menjelaskan penyebab dan menyediakan tautan pemeriksaan serta pilihan Arsipkan. Invoice dibatalkan, biaya ditolak, serta bonrate draf/batal yang belum dibayar tetap dapat disimpan bersama catatan di Sampah.

Semua ketentuan diperiksa ulang dalam transaksi ketika admin menekan konfirmasi. Nomor versi mencegah penghapusan atau pemulihan menggunakan data lama.

## Pemulihan

Buka **Pengiriman > Sampah**. Daftar menampilkan nomor urut, B/L, kapal/voyage, tanggal dihapus, pengguna, alasan, serta Detail dan Pulihkan. Data di Sampah hanya dapat dibaca. Konfirmasikan **Pulihkan** untuk mengembalikan catatan yang sama beserta seluruh dokumen. Catatan yang semula diarsipkan kembali ke arsip; catatan aktif kembali ke daftar aktif.

Admin dan Super Admin dapat menghapus ke Sampah serta memulihkan. Penghapusan permanen dan pengosongan Sampah tidak disediakan. Nomor B/L langsung dilepas ketika pengiriman masuk Sampah. Alur **hapus > unggah ulang > buat pengiriman baru** tidak meminta pemulihan. Pemeriksaan nomor hanya mencakup pengiriman aktif dan arsip. Data lama tetap tersimpan di Sampah, terpisah dari pengiriman baru.

Jika nomor B/L lama sudah digunakan pengiriman pengganti, pemulihan ditahan dengan pesan yang menjelaskan benturan dan tautan ke pengiriman tersebut. Ubah nomor atau hapus pengiriman pengganti sebelum memulihkan data lama. Nomor diperiksa ulang dalam transaksi pemulihan; konfirmasi lama tidak dapat melewati pemeriksaan ini.

## Data dan cakupan

Status Sampah disimpan pada `SeaBill.registerData.trash`, termasuk waktu, pengguna, alasan, status arsip sebelumnya, dan jumlah keterkaitan. Kolom arsip juga mengunci jalur perubahan dokumen/operasional yang sudah ada. Saat dihapus, `registerIdentity` dilepas menjadi null; nomor dokumen `billNumber` tetap tersimpan. Pemulihan mengambil kembali identitas unik jika tersedia. Migrasi `20261030010000_release_trashed_bl_identity` melepas identitas pada data yang sebelumnya sudah berada di Sampah tanpa mengubah nomor, dokumen, atau riwayat. Jalankan `prisma migrate deploy` saat memperbarui instalasi; skrip start-demo menjalankannya otomatis. File fisik tidak dihapus atau dimasukkan ke antrean pembersihan. Riwayat `SHIPMENT_TRASHED` dan `SHIPMENT_RESTORED` mencatat kedua tindakan, termasuk alasan penghapusan setelah pemulihan.

Daftar aktif, arsip, gabungan aktif/arsip, ringkasan dasbor, pemilihan Packing List, hitungan master kapal/voyage, dan ekspor biasa mengecualikan Sampah. Dokumen dan rekap historis yang sudah dihasilkan tetap disimpan. Pengiriman di Sampah tidak dapat dipilih sebagai sumber rekap baru. Antrean unggahan memperlihatkan status Pengiriman di Sampah ketika disegarkan.

## Validasi

```powershell
cd backend
npm.cmd test
npm.cmd run test:documents
cd ..\frontend
npm.cmd test
cd ..
node scripts/test-shipment-trash.mjs
node scripts/test-reuse-trashed-bl.mjs
$env:SCMU_QA_WIDTH = '390'
node scripts/test-shipment-trash.mjs
node scripts/test-reuse-trashed-bl.mjs
Remove-Item Env:\SCMU_QA_WIDTH
```

Uji integrasi memerlukan demo terisolasi pada port 5000/5173 dan database demo 55432. Pengujian membuat dan membersihkan data sintetis miliknya; memeriksa alasan, ketergantungan, API hanya baca, nomor B/L, ekspor, riwayat, pemulihan, dan hash file asli. Data pengguna tidak dihapus oleh pengujian.
