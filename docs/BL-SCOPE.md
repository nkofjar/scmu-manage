# Lingkup pengiriman dan B/L

Panduan aktif: [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md).

- `/shipments/:id`: pengiriman induk kapal/voyage/periode, daftar B/L, sumber bersama dan rekap serta konsolidasi baca saja.
- `/bl-register/:id`: ringkasan, dokumen, PL, Bonrate, biaya dan riwayat B/L terpilih. Bukan seluruh isi kapal.

Berkas bersama boleh dirujuk tanpa unggah ganda, tetapi isi sumber tetap dipetakan ke B/L yang tepat. Rekap kapal bukan PL internal setiap B/L. Rincian PL dan serah terima tidak otomatis diwarisi hanya karena nomor kontainer atau kapal sama. Upload dan perubahan harus memeriksa sumber/ownership dan versi.

Satu pekerjaan multi-kontainer/penerima tetap satu Bonrate/nilai, bukan satu transaksi per lampiran. Pekerjaan lintas B/L tidak membebankan jumlah penuh ke masing-masing B/L. Catat serah terima → simpan → cetak Surat Jalan Mobil; bukti opsional dan tidak ada kuota/payroll/persetujuan direktur sebagai syarat cetak.

Biaya operasional ditulis di B/L. Pengiriman hanya mengonsolidasikan; biaya bersama lama tetap legacy, tidak otomatis dialokasikan. Riwayat B/L hanya perubahan terkait sumber itu. Snapshot harga/PDF lama, JobOrder dan kunci invoice/payment/upah tetap diperlukan.

Tes scope: `npm.cmd --prefix frontend run test:scope`; backend gunakan runner isolated pada [README](../README.md#pengujian-saat-ini). Perintah adalah petunjuk, bukan laporan hasil tes.
