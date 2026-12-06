# Nilai Bonrate — bukan alur payroll

Nama berkas ini dipertahankan untuk tautan lama. Panduan operasional aktif: [CURRENT-WORKFLOW](CURRENT-WORKFLOW.md).

Bonrate baru mencatat biaya operasional (`economicPurpose: OPERATIONAL_EXPENSE`) dengan harga server pada `expenseSnapshot` dari tarif `OPERATING_COST`. Simpan menyinkronkan satu charge `COST` per pekerjaan yang memenuhi syarat, bukan pendapatan atau payroll. Harga belum tersedia/ambigu tetap belum dihargai, bukan nol; tarif jual/upah bukan fallback biaya. Satuan pricing dan nama helper/alias preview historis yang menyebut wage tidak mengubah kontrak ini. Catatan historis `COMPANY_REVENUE` tetap memakai `revenueSnapshot` dan dibaca sebagai pendapatan terpisah; snapshot upah lama dan data tanpa penanda tetap historis dan tidak dikonversi otomatis.

Satu pekerjaan dengan beberapa penerima, barang, kontainer atau bukti tetap satu Bonrate dan satu nilai pekerjaan. Pilih INTERNAL/EXTERNAL secara eksplisit; internal hanya master karyawan internal/kendaraan OWN yang memenuhi syarat, eksternal adalah trucking luar dan boleh diisi manual tanpa perusahaan vendor. Jangan mengklasifikasi histori otomatis.

Catat serah terima → simpan Bonrate → cetak Surat Jalan Mobil. Bukti opsional. Tidak ada instruksi memilih skema jatah direktur, Ajukan, Verifikasi, rekap upah atau Ajukan pembayaran dalam alur ini. Kunci upah/invoice/payment lama dan PDF tersimpan tetap dipertahankan; pensiunnya layar tidak mengizinkan membuka kunci atau menghapus histori.

Pengujian: [README](../README.md#pengujian-saat-ini). Restart: [DEMO](DEMO.md). Cleanup dan retained dependencies: [CODE-CLEANUP](CODE-CLEANUP.md).
