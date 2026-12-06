# Editor pemeriksaan B/L

## Kontrak arah antarmuka

- **Mode:** Operate. Staf kantor memeriksa bukti dan memperbaiki data administrasi pada layar desktop; pada telepon, dokumen dan form ditampilkan bergantian.
- **Thesis:** satu pengiriman kapal menampung banyak B/L; setiap B/L memiliki file dan form sendiri, bukan satu form kapal yang panjang.
- **Bahasa visual:** pertahankan komponen, warna, tipografi dan fokus keyboard SCMU. Tidak mengganti sistem desain.
- **Alur:** daftar B/L → sumber asli di kiri dan form standar di kanan → simpan → B/L berikutnya. Navigasi tidak boleh menukar identitas file dan form.
- **Viewport pertama:** identitas kapal/B/L, navigasi daftar dan tindakan simpan dapat ditemukan tanpa menggulir seluruh form. Panel dokumen tetap terlihat saat form panjang digulir; mobile memakai tab dokumen/form.
- **Form:** arah disetujui pengguna: “kiri itu filenya, kanan itu template formnya”; `seed: none (pinned)`. Pembacaan otomatis adalah bantuan, bukan syarat mengisi manual.
- **Selesai:** implementasi dianggap selesai setelah pengujian komponen, integrasi, browser desktop/mobile, build terisolasi dan pemeriksaan runtime. Uji sintetis tidak membuktikan mutu ekstraksi seluruh dokumen mitra atau transaksi pada database asli.

## Batas data

- File asli tidak diedit. Koreksi disimpan melalui kontrak register yang ada, dengan versi optimistis dan alasan revisi.
- Saran revisi dibandingkan dengan nilai saat ini. Isian yang sudah terisi tidak dipilih otomatis; pilihan penggantian dan konfirmasi harus eksplisit.
- Data tidak diketahui tetap kosong. Status kelengkapan form bukan verifikasi fisik, pembayaran, atau izin pelepasan barang.
- B/L tetap ringkasan administrasi. PL mitra merupakan sumber rincian independen; perubahan B/L tidak menulis ulang PL mitra atau arsip keluaran.
- Pindah/menutup form kotor menawarkan simpan, buang perubahan atau tetap mengedit. Setelah hasil simpan tak pasti, pemulihan harus hanya membaca; tidak mengirim ulang penulisan.
- Unggah beberapa file memakai antrean. Pemeriksaan lokal per file berbeda dari tindakan akhir **Simpan**.
- Satu PDF yang berisi beberapa B/L hanya dibagi melalui rentang halaman yang ditentukan pengguna; tidak membuat identitas B/L berdasarkan tebakan nama file atau jumlah halaman.

## Pemeriksaan regresi terisolasi

- `node scripts/test-bill-review-workspace.mjs`: form tersimpan, kepemilikan sumber, navigasi, perlindungan simpan ganda dan pemulihan hanya-baca.
- `node scripts/test-bl-review-queue.mjs --browser`: antrean unggahan dan draf lokal, desktop 1440 px dan mobile 390 px.
- `node scripts/test-bill-review-browser.mjs`: komponen nyata dengan penyimpanan sintetis di browser; bahasa Indonesia/Inggris, desktop/mobile. Ini bukan transaksi database asli.
- `node scripts/test-bl-revision-review.mjs`: nilai lama/usulan baru, pilihan penggantian eksplisit dan pembatalan konfirmasi saat data berubah.
- `node --require ./scripts/helpers/isolated-backend-preload.cjs --test backend/test/blImportSplit.test.js backend/test/blEditorIsolation.test.js`: PDF sintetis, provenance asli, serta snapshot alokasi yang tidak berubah pada koreksi B/L biasa.

Pemisahan PDF membuat sesi pemeriksaan anak, bukan langsung membuat B/L. Halaman yang tidak dipilih tetap ada pada PDF asli. Anak hasil pemisahan diisi manual dan tidak membawa dugaan nomor B/L atau identitas kapal. Koreksi B/L biasa tidak memilih ulang rincian PL atau memperbarui snapshot alokasi lama secara otomatis.
