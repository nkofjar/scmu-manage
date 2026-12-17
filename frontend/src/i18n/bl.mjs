import { useLanguage } from './LanguageContext';
import { blScopeEnglish } from './blScope.mjs';
import { operatingCostsEnglish } from './operatingCosts.mjs';
import { driverWagesEnglish } from './driverWages.mjs';
const deliveryPricesEnglish = {
 'Download Packing List':'Download Packing List',
 'Buka Packing List':'Open Packing List',
 'Ubah B/L':'Edit B/L',
 'Mengikuti jadwal pengiriman kapal':'Follows the vessel shipment schedule',
 'Tarif historis: kategori asal tetap dipertahankan. Mengubah jenis muatan atau satuan tidak mengubah kategori tarif maupun riwayat upah.':'Legacy tariff: the original category is preserved. Changing cargo type or unit does not change its tariff category or wage history.',
 'Pendapatan layanan perusahaan':'Company service revenue',
 'Tarif historis — kategori asal dipertahankan':'Legacy tariff — original category preserved',
 'Tarif pendapatan layanan perusahaan berdasarkan wilayah, jenis muatan, dan satuan tarif; bukan upah sopir atau biaya operasional.':'Company service revenue tariffs by region, cargo type and tariff unit; not driver wages or operating expenses.',
 'Tujuan pengantaran & harga':'Delivery destinations & prices',
 'Daftar tujuan pengantaran dan harga layanan pelanggan.':'Delivery destinations and customer service prices.',
};
export const blIndonesia = {
 'MISSING_SACK_QUANTITY':'Belum ada jumlah dengan jenis colli SAK pada serah terima.',
 'MISSING_REGION':'Wilayah tarif belum ditentukan.','MISSING_ACTUAL_WEIGHT':'Berat aktual total belum diisi.','MISSING_DATE':'Tanggal selesai belum diisi.','NO_MATCHING_TARIFF':'Belum ada tarif upah yang sesuai wilayah dan jenis perhitungan ini.','AMBIGUOUS_TARIFF':'Ada lebih dari satu tarif upah yang cocok; periksa master tarif.','MISSING_PRICE':'Harga upah belum ditentukan.','AMOUNT_OUT_OF_RANGE':'Hasil upah melebihi batas nominal.',
 'Service name':'Nama layanan','Generated automatically when saved':'Dibuat otomatis saat disimpan',
 'Jenis angkutan':'Jenis muatan', 'Jenis Angkutan':'Jenis Muatan',
 'B/L register':'Pengiriman','New B/L':'Tambah pengiriman','Container operations':'Operasional kontainer','JPT tariffs':'Tarif JPT',
 'One register, from vessel to empty return.':'Satu register, dari kapal hingga kembali kosong.',
 'Search B/L':'Cari B/L','Month':'Bulan','Vessel':'Kapal','Port':'Pelabuhan','Operational status':'Status operasional','Refresh':'Muat ulang','All statuses':'Semua status',
 'Active B/L':'B/L aktif','Pending at port':'Menunggu di pelabuhan','Dooring':'Dooring','Pending empty return':'Belum kembali kosong','Incomplete documents':'Dokumen belum lengkap','Unpaid invoices':'Invoice belum lunas','Free-time alerts':'Peringatan free time',
 'Register / B/L':'Register / B/L','Vessel / voyage':'Kapal / VOY','Origin / destination':'Asal / tujuan','Book dates out / in':'Tanggal keluar / masuk buku','Containers':'Kontainer','Cargo / parties':'Muatan / pihak','Operations / finance':'Operasional / keuangan',
 'No B/L records match these filters.':'Tidak ada B/L sesuai filter ini.','Unknown':'Belum diketahui','Open B/L':'Buka B/L','Operational progress':'Progres operasional','Receivable':'Piutang','Payment status unavailable':'Status pembayaran belum tersedia','Empty returned':'Kembali kosong',
 'No containers recorded':'Belum ada kontainer tercatat','Identity':'Identitas','Documents':'Dokumen','Costs':'Biaya','History':'Riwayat','Save B/L':'Simpan B/L','Saving...':'Menyimpan...','Save containers':'Simpan kontainer','Add container':'Tambah kontainer','Remove':'Hapus','Cancel':'Batal',
 'A receiver job and sea shipment are created automatically. No quotation or pre-created job is required.':'Job penerima dan pengiriman laut dibuat otomatis. Tidak perlu penawaran atau membuat job terlebih dahulu.',
 'Revision note':'Alasan revisi','Register number':'Nomor register','B/L number':'Nomor B/L','Carrier':'Pelayaran','Voyage':'Voyage','Port of loading':'Pelabuhan asal','Port of discharge':'Pelabuhan tujuan','Shipper':'Pengirim','Consignee':'Penerima','Customer name':'Nama pelanggan','Billing party':'Pihak tagihan','Cargo description':'Uraian barang','Book date out':'Tanggal keluar','Book date in':'Tanggal masuk','Date meaning':'Makna tanggal','Notes':'Catatan',
 'Book dates out / in — meaning unconfirmed':'Tanggal keluar/masuk buku — makna belum dikonfirmasi','UNCONFIRMED':'Belum dikonfirmasi','VESSEL':'Kapal','CONTAINER':'Kontainer','DOCUMENT':'Dokumen',
 'Container number':'Nomor kontainer','Seal':'Segel','Size':'Ukuran','Goods':'Barang','Destination address':'Alamat tujuan','REGISTERED':'Terdaftar','READY':'Siap','GATE_OUT':'Keluar gerbang','DOORING':'Dooring','STRIPPED':'Bongkar selesai','EMPTY_RETURNED':'Kembali kosong',
 'Planned delivery':'Rencana antar','Gate out':'Keluar gerbang','Stripped at':'Selesai bongkar','Empty returned at':'Kembali kosong pada','Free time until':'Batas free time','Vehicle number':'Nomor kendaraan','Driver':'Pengemudi','Vendor':'Vendor',
 'Manage job documents':'Kelola dokumen job','Sea transport documents':'Dokumen angkutan laut','Existing verification and release approvals remain required. Operational updates do not release cargo.':'Verifikasi dan persetujuan release tetap wajib. Pembaruan operasional tidak me-release barang.',
 'Open job finance':'Buka keuangan job','Open activity log':'Buka log aktivitas','Tariff estimator':'Estimasi tarif','Select tariffs explicitly. Disabled or unconfirmed rates cannot be used.':'Pilih tarif secara eksplisit. Tarif nonaktif atau belum dikonfirmasi tidak dapat digunakan.',
 'Estimate':'Hitung estimasi','Propose revenue':'Ajukan pendapatan','No rates selected':'Belum ada tarif dipilih','Select at least one tariff.':'Pilih setidaknya satu tarif.','Revenue proposed for the existing approval workflow, not invoiced or approved.':'Pendapatan diajukan melalui alur persetujuan yang ada, belum ditagih atau disetujui.',
 'Package / component overlap: confirm no duplicate billing before proposing charges.':'Paket / komponen berpotensi tumpang tindih: pastikan tidak ada tagihan ganda sebelum mengajukan.',
 'PPh 23 2% is reference only; tax basis is unconfirmed. No tax is added automatically.':'PPh 23 2% hanya referensi; dasar pajak belum dikonfirmasi. Tidak ada pajak ditambahkan otomatis.',
 'Description':'Uraian','Unit':'Satuan','Quantity':'Jumlah','Unit price':'Harga satuan','Amount':'Nilai','Total':'Total','VAT included':'Termasuk PPN','VAT excluded':'Belum termasuk PPN','Confirmation required':'Perlu konfirmasi','Disabled':'Nonaktif','Enabled':'Aktif','CONTAINER':'Kontainer','BL':'B/L',
 'Tariff master':'Master tarif','New tariff':'Tarif baru','Edit tariff':'Ubah tarif','Edit':'Ubah','Save tariff':'Simpan tarif','Read-only. Only directors and super admins may change tariffs.':'Hanya baca. Hanya direktur dan super admin dapat mengubah tarif.',
 'Code':'Kode','Category':'Kategori','Currency':'Mata uang','VAT rate':'Tarif PPN','Effective from':'Berlaku mulai','Effective to':'Berlaku hingga','No tariffs available':'Belum ada tarif tersedia','Changes saved.':'Perubahan tersimpan.',
 'This record changed. Reload before editing again. Your unsaved values are retained.':'Data telah berubah. Muat ulang sebelum mengedit lagi. Nilai yang belum disimpan tetap dipertahankan.',
 'Reload record':'Muat ulang data','Back to register':'Kembali ke pengiriman','No activity yet':'Belum ada aktivitas','Date':'Tanggal','Action':'Tindakan','User':'Pengguna','Details':'Rincian','Approved revenue':'Pendapatan disetujui','Approved cost':'Biaya disetujui','Unbilled':'Belum ditagih','Payable':'Utang','Status':'Status','Search tariffs':'Cari tarif','No container sizes are inferred.':'Ukuran kontainer tidak ditebak.'
};
export function useBL() { const language = useLanguage(); return { ...language, t:(key) => language.language === 'id' ? (blIndonesia[key] ?? language.t(key)) : (['Jenis angkutan','Jenis Angkutan','Jenis muatan','Jenis Muatan'].includes(key) ? 'Cargo type' : driverWagesEnglish[key] ?? deliveryPricesEnglish[key] ?? operatingCostsEnglish[key] ?? blScopeEnglish[key] ?? language.t(key)) }; }
