# Pengiriman, serah terima dan Bonrate

Alur aktif: **Pengiriman/impor → B/L dan kontainer → serah terima aktual → simpan Bonrate → cetak Surat Jalan Mobil**. Panduan lengkap: [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md).

Pengiriman induk mengelompokkan kapal/voyage/periode, B/L dan dokumen bersama. Detail B/L hanya menampilkan sumber/pekerjaan terkait B/L terpilih. Dokumen dapat menyusul; lampiran bukti serah terima opsional. Rincian penerima, tujuan, barang dan bukti berada dalam Daftar Serah Terima Barang yang sama.

Satu pekerjaan dapat memiliki beberapa penerima dan kontainer tetapi tetap satu Bonrate/nilai. Cetak ulang bukan pekerjaan baru. Tidak ada tahap submit/verify, kuota direktur atau payroll sebagai syarat cetak. Validasi server, ownership sumber dan penguncian dokumen terbit tetap berlaku.

INTERNAL memerlukan karyawan internal aktif dan kendaraan OWN yang memenuhi klasifikasi/perusahaan; EXTERNAL memakai master sopir/kendaraan luar yang memenuhi syarat atau manual, tidak otomatis berarti vendor. Pilihan tipe eksplisit, bukan auto-classification histori.

Nilai baru adalah biaya operasional `OPERATIONAL_EXPENSE` dengan `expenseSnapshot` server dan satu charge `COST` per pekerjaan, bukan pendapatan atau payroll. Tarif jual tidak dipakai untuk mengisi biaya yang belum diketahui. Biaya tambahan ditulis terpisah pada B/L dengan komponen eksplisit (makan staf/sopir, KP3, karantina, kendaraan/kas eksternal, forklift/alat berat, pengawalan, lainnya); komponen tidak mengganti kategori biaya umum. Konsolidasi pengiriman baca saja.

Rekap PDF/Excel mengutamakan biaya pekerjaan + tambahan per B/L/jenis. Pekerjaan multi-kontainer dihitung sekali. Harga belum diketahui tetap kosong dengan alasan, bukan nol; total merupakan subtotal nominal tercatat yang diketahui, bukan pembayaran. Biaya bersama lama ditampilkan dengan subtotal tersendiri di luar total utama dan tidak dialokasikan otomatis. `COMPANY_REVENUE`/`revenueSnapshot`, snapshot upah lama, relasi invoice/payment/upah dan PDF tersimpan dipertahankan. Pendapatan historis dan keuangan umum tersedia terpisah, bukan laporan akhir biaya operasional.

[Demo/restart](DEMO.md) · [Pengujian aman](../README.md#pengujian-saat-ini) · [Audit cleanup](CODE-CLEANUP.md).
