# Pengiriman berdasarkan perjalanan kapal

Satu pengiriman mengelompokkan kapal, voyage/periode, tujuan, B/L dan dokumen terkait. Ini bukan dispatch planning atau persetujuan direktur. [Alur aktif](CURRENT-WORKFLOW.md).

1. Buka Pengiriman (`/bl-register`), pilih Tambah pengiriman dan impor/periksa B/L atau isi manual.
2. Buka detail pengiriman (`/shipments/:id`) untuk B/L, dokumen bersama, PL/rekap dan konsolidasi. Hindari pengiriman ganda karena file/penerima berbeda.
3. Buka detail B/L untuk sumber, kontainer, serah terima, Bonrate dan biaya milik B/L itu.
4. Simpan Bonrate pekerjaan yang sudah dilakukan, lalu cetak Surat Jalan Mobil. Lampiran opsional; tanpa pengajuan/verifikasi/jatah direktur/payroll.

Biaya operasional dicatat langsung pada B/L, bukan pengiriman kapal. Konsolidasi baca saja; biaya bersama historis tidak otomatis dibagi. Nilai Bonrate baru merupakan biaya operasional (`OPERATIONAL_EXPENSE`, `expenseSnapshot` server dari tarif `OPERATING_COST`), dengan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Harga belum tersedia/ambigu tetap belum dihargai tanpa fallback tarif jual/upah. Catatan historis `COMPANY_REVENUE`/`revenueSnapshot` tetap pendapatan terpisah; snapshot upah lama dan data tanpa penanda tidak dikonversi otomatis. Pekerjaan multi-kontainer tidak menggandakan nilai; sumber multi-B/L yang belum dialokasikan tetap perlu diselesaikan secara eksplisit.

## Jadwal pelabuhan dan Packing List kapal

- ETA/tiba, batas storage, mulai demurrage, dan batas kembali kosong diisi sekali pada pengiriman kapal/voyage yang bersangkutan. Form selalu terbuka pada ringkasan pengiriman. Jadwal tidak melekat pada master kapal dan tidak dibawa otomatis ke voyage berikutnya.
- B/L yang terhubung menampilkan jadwal pengiriman sebagai baca-saja, dengan tautan ke pengiriman untuk mengubahnya. Tenggat B/L lama tetap disimpan sebagai bukti untuk diperiksa, bukan dipilih atau digabung otomatis. B/L lama tanpa pengiriman mempertahankan jalur penyuntingan sebelumnya.
- Packing List kapal menggabungkan beberapa B/L dalam satu blok bila penerima dan pengirim sama. Penerima sama dengan pengirim berbeda tetap mempunyai blok terpisah yang berdekatan. Pencocokan hanya mengabaikan kapital dan spasi berlebih; nama mirip tidak disamakan otomatis, dan identitas kosong tidak digabung antar-B/L.
- Nomor B/L sumber tetap melekat pada setiap baris kontainer. Pengelompokan cetak tidak memindahkan kepemilikan sumber, mengonfirmasi pemetaan barang, atau membagi berat kelompok ke kontainer. Arsip/snapshot cetak lama tidak dibuat ulang ketika jadwal atau pengelompokan berubah.

Arsip, Sampah, versi, audit dan invoice/payment/upah locks historis tetap dipertahankan. Hilangnya layar finansial tidak menghapus dependensi itu atau mengizinkan menghapus transaksi. Data lama tidak ditautkan ke tahun/periode yang ditebak.

[API](API.md) · [Audit cleanup](CODE-CLEANUP.md) · [Restart aman](DEMO.md) · [Pengujian](../README.md#pengujian-saat-ini). Migrasi/provisioning tidak menjadi langkah restart rutin.
