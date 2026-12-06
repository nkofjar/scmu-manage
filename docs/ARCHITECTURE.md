# SCMU — Arsitektur alur inti

## Jalur aplikasi

```text
React/Vite → App routes → API terautentikasi Express
                         → layanan/domain → Prisma/PostgreSQL
                         → file privat dan snapshot PDF/Excel
```

Bukti entry point: [App.jsx](../frontend/src/App.jsx), [Sidebar.jsx](../frontend/src/components/Layout/Sidebar.jsx), [server.js](../backend/server.js). Alur produk: [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md).

UI aktif mencakup Dashboard, Pengiriman, detail pengiriman/B/L, Packing List, master rute/biaya operasional/kendaraan-sopir, pengguna dan pengaturan. Tidak ada layar direktur, pajak, payroll, RFQ, job offer atau invoice aktif. Master kapal/pihak/barang masih merupakan dependensi selector/impor/histori walau halaman mandirinya tidak diperlukan.

## Model dan lingkup

- ShippingJourney mengelompokkan kapal/voyage/periode dan B/L terkait.
- SeaBill/registerData/kontainer menyimpan sumber B/L serta referensi dokumen.
- JobOrder dan referensi Shipment tetap diperlukan secara internal oleh B/L; bukan layar penawaran kerja.
- Serah terima penerima berada dalam satu pekerjaan Bonrate. Banyak penerima/kontainer/lampiran tidak berarti banyak nilai pekerjaan.
- JobCharge menampung pencatatan pendapatan/biaya terpisah. Invoice/payment dan snapshot upah historis tetap menjadi dependensi penguncian, bukan layar aktif.
- Dokumen privat dan dispatch menyimpan keluaran/snapshot historis; PDF tersimpan tidak ditulis ulang hanya karena kode tarif berubah.

## Kontrak keuangan dan keselamatan

Nilai Bonrate baru: `economicPurpose: OPERATIONAL_EXPENSE` dan `expenseSnapshot` server dari tarif `OPERATING_COST`. Simpan menyinkronkan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Tarif jual/upah tidak menjadi fallback biaya yang belum diketahui/ambigu. Catatan historis `COMPANY_REVENUE`/`revenueSnapshot` tetap pendapatan terpisah; snapshot upah lama dan data tanpa penanda tidak ditafsirkan ulang atau dikonversi otomatis. Biaya operasional ditulis pada B/L; pengiriman hanya mengonsolidasikan. Status APPROVED internal bukan persetujuan manusia atau bukti pembayaran.

Autentikasi JWT, otorisasi staff, isolasi source/ownership, versi optimistis, lifecycle/arsip/Sampah serta kunci finansial lama tetap dijaga. Cetak tidak otomatis memverifikasi pekerjaan payroll atau membayar. Lampiran bukti opsional. Tidak ada alur kuota atau persetujuan direktur sebagai prasyarat.

Cleanup mengurangi modul dormant, bukan schema/history/database. [CODE-CLEANUP](CODE-CLEANUP.md) menjelaskan retained dependencies dan batas penghapusan. [API](API.md) hanya mencantumkan mount aktif.

Purge pengiriman memisahkan penghapusan graf database dari penghapusan byte. Intent `DocumentFilePurge` bertanda `REFERENCE_CREATION_NOT_COORDINATED` ditunda tanpa `unlink` karena writer referensi belum berbagi protokol koordinasi; transaksi serializable tidak membuat penghapusan filesystem dapat di-rollback. Cleanup lampiran/impor biasa tanpa marker tetap berjalan setelah pemeriksaan referensi. Lihat [kontrak purge](SHIPMENT-TRASH.md#kontrak-backend-penghapusan-permanen-source-saat-ini).

## Operasi dan verifikasi

[DEMO](DEMO.md) memisahkan restart runtime-only dari install/generate/migrate/build. Gunakan runner unit backend isolated pada [README](../README.md#pengujian-saat-ini). Pemeriksaan statis bukan hasil suite, build atau bukti versi yang sedang berjalan.
