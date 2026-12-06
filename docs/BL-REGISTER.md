# Register B/L dalam alur inti

Panduan utama: [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md).

1. Buka **Pengiriman** (`/bl-register`), buat manual atau impor B/L.
2. Pilih kapal/voyage/periode dan lengkapi B/L, pihak serta kontainer. Periksa hasil baca dokumen; nilai yang tidak terbaca tidak ditebak.
3. Buka satu B/L (`/bl-register/:id`) untuk dokumen, PL, Bonrate, biaya dan riwayat khusus sumber itu. Pengiriman induk (`/shipments/:id`) mengelompokkan B/L dan rekap.
4. Catat serah terima aktual dan simpan satu Bonrate pekerjaan, lalu cetak Surat Jalan Mobil. Bukti opsional, tanpa submit/verify/jatah direktur.
5. Catat biaya operasional pada B/L; pengiriman hanya mengonsolidasikan. Rute pengiriman dan Jenis biaya operasional berada langsung di Master Data.

JobOrder/referensi Shipment internal tetap diperlukan; bukan layar job offer. Tarif dan snapshot historis tidak ditulis ulang. Nilai Bonrate baru adalah biaya operasional (`OPERATIONAL_EXPENSE`, `expenseSnapshot` server dari tarif `OPERATING_COST`), dengan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Harga belum tersedia/ambigu tetap belum dihargai tanpa fallback tarif jual/upah. Catatan historis `COMPANY_REVENUE`/`revenueSnapshot` tetap pendapatan terpisah; snapshot upah lama dan data tanpa penanda tidak dikonversi otomatis. Daftar nominal tarif atau aturan pajak lama bukan instruksi pricing saat ini.

Versi, ownership sumber, lifecycle dan kunci finansial historis tetap berlaku. Tidak ada tahap direktur atau pembuatan invoice/pembayaran otomatis. Lihat [audit cleanup](CODE-CLEANUP.md) dan [tes aman](../README.md#pengujian-saat-ini).
