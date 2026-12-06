import { DataTable, Notice, usePagedResource } from '../../components/jpt/Workspace';
import { useBL } from '../../i18n/bl.mjs';

const actions = {
  VOYAGE_PACKING_CREATED: ['Packing List kapal dibuat', 'Vessel Packing List created'],
  JOURNEY_CREATED: ['Pengiriman dibuat', 'Shipment created'],
  JOURNEY_UPDATED: ['Data kapal diperbarui', 'Vessel shipment updated'],
  JOURNEY_FILE_UPLOADED: ['Dokumen diunggah', 'Document uploaded'],
  JOURNEY_FILE_LINKED: ['Tautan dokumen diperbarui', 'Document links updated'],
  JOURNEY_FILE_REMOVED: ['Dokumen dihapus', 'Document removed'],
  JOURNEY_TRASHED: ['Pengiriman dipindahkan ke Sampah', 'Shipment moved to Trash'],
  JOURNEY_RESTORED: ['Pengiriman dipulihkan', 'Shipment restored'],
  JOURNEY_DEADLINES_UPDATED: ['Jadwal kapal diperbarui', 'Vessel schedule updated'],
  JOURNEY_ARCHIVED: ['Status arsip pengiriman diubah', 'Shipment archive status changed'],
  JOURNEY_FILE_LINKS_UPDATED: ['Tautan dokumen diperbarui', 'Document links updated'],
  JOURNEY_SUPPORTING_FILE_UPLOADED: ['Dokumen pendukung diunggah', 'Supporting document uploaded'],
  JOURNEY_PACKING_FILE_UPLOADED: ['Packing List diunggah', 'Packing List uploaded'],
  DRIVER_EVIDENCE_UPLOADED: ['Bukti bonrate diunggah', 'Bonrate evidence uploaded'],
};

// Historical JSON is untrusted: read only known fields, never coerce objects.
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = value => typeof value === 'string' ? value.slice(0, 2000) : '';
const date = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return '';
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value.slice(0, 10) ? value.slice(0, 10) : '';
};
const deadlineFields = [
  ['etaDate', 'ETA / tiba', 'ETA / arrival'],
  ['storageUntil', 'Batas storage', 'Storage deadline'],
  ['demurrageFrom', 'Mulai demurrage', 'Demurrage starts'],
  ['emptyReturnDue', 'Batas kembali kosong', 'Empty return deadline'],
];

function ActivityDetails({ row, english }) {
  const metadata = object(row.metadata);
  const snapshot = object(metadata.snapshot);
  const fields = object(metadata.fields);
  const deadlines = object(metadata.deadlines);
  const previous = object(metadata.previous);
  const records = Array.isArray(snapshot.records) ? snapshot.records : [];
  const billNumbers = records.map(record => text(object(record).billNumber)).filter(Boolean).join(', ').slice(0, 2000);
  const values = [
    ['Nomor dokumen', 'Document number', text(snapshot.number) || text(metadata.number)],
    ['B/L', 'B/L', text(metadata.billNumber) || billNumbers],
    ['Kontainer', 'Containers', Number.isSafeInteger(snapshot.containerCount) && snapshot.containerCount >= 0 ? snapshot.containerCount : null],
    ['Berkas', 'File', text(metadata.originalName)],
    ['Nama kapal', 'Vessel name', text(fields.vesselName)],
    ['Voyage', 'Voyage', text(fields.voyageNumber)],
    ['Periode', 'Period', text(fields.period)],
    ['Pelabuhan tujuan', 'Port of destination', text(fields.destination)],
    ['Tanggal berangkat', 'Departure date', date(fields.departureDate)],
    ['Tanggal tiba', 'Arrival date', date(fields.arrivalDate)],
    ...deadlineFields.map(([key, id, en]) => [id, en, date(deadlines[key])]),
    ['Alasan', 'Reason', text(metadata.reason) || text(previous.reason)],
    ['Dihapus oleh', 'Deleted by', text(previous.deletedByName)],
    ['Status arsip', 'Archive status', typeof metadata.archived === 'boolean' ? (metadata.archived ? (english ? 'Archived' : 'Diarsipkan') : (english ? 'Active' : 'Aktif')) : ''],
  ].filter(([, , value]) => value !== null && value !== '');

  return <details>
    <summary className="cursor-pointer">{english ? 'View details' : 'Lihat rincian'}</summary>
    {values.length ? <dl className="space-y-2 mt-2">{values.map(([id, en, value]) => <div key={id}>
      <dt className="text-sm text-zinc-500">{english ? en : id}</dt>
      <dd className="break-words">{value}</dd>
    </div>)}</dl> : <p className="text-sm text-zinc-500 mt-2">{english ? 'No additional details.' : 'Tidak ada rincian tambahan.'}</p>}
  </details>;
}

export default function JourneyActivity({ journeyId }) {
  const { language, t } = useBL();
  const english = language === 'en';
  const history = usePagedResource(`/journeys/${journeyId}/activity`, {}, 'journeyHistory');

  return <section data-journey-activity>
    <Notice message={history.error} />
    <DataTable rows={history.rows} pagination={history.pagination} empty={english ? 'No shipment activity yet.' : 'Belum ada riwayat pengiriman.'} columns={[
      { key: 'createdAt', label: t('Date'), render: row => text(row.createdAt).slice(0, 19).replace('T', ' ') || '—' },
      { key: 'action', label: english ? 'Activity' : 'Kegiatan', primary: true, render: row => (typeof row.action === 'string' && Object.hasOwn(actions, row.action) ? actions[row.action] : ['Aktivitas pengiriman', 'Shipment activity'])[english ? 1 : 0] },
      { key: 'user', label: t('User'), render: row => text(object(row.user).name) || '—' },
      { key: 'metadata', label: t('Details'), render: row => <ActivityDetails row={row} english={english} /> },
    ]} />
  </section>;
}
