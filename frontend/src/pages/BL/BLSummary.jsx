import { ArrowRight } from 'lucide-react';
import { useBL } from '../../i18n/bl.mjs';
import { Link } from 'react-router-dom';
import { DataTable, Notice, useResource } from '../../components/jpt/Workspace';
import { containerWorkCounts } from './containerWorkCounts.mjs';

function ReadField({ label, children }) { const { t } = useBL(); return <div><dt>{t(label)}</dt><dd>{children==null||children===''?'—':children}</dd></div>; }
export default function BLSummary({ bill }) {
  const { t } = useBL(); const book = bill.register || {};
  // The versioned read key refreshes counts after a persisted B/L change.
  const countsUrl = bill.journeyId ? `/bl-register/${bill.id}/driver-operations?summaryVersion=${encodeURIComponent(bill.version ?? '')}` : null;
  const operations = useResource(countsUrl);
  const countsReady = !bill.journeyId || (!operations.loading && !operations.error && operations.loadedUrl === countsUrl && Array.isArray(operations.data?.works));
  const containers = containerWorkCounts(bill, bill.journeyId ? operations.data?.works || [] : undefined);
  const countCell = field => row => countsReady ? <Link className="text-brand-500 underline tabular-nums" to={`/bl-register/${bill.id}?tab=driver-bons`} title={`${t('Bonrate Sopir')} · ${row.number}`}>{row[field]}</Link> : '—';
  return <section data-bl-summary className="space-y-5">
    <section className="bl-section">
      <div className="bl-section-heading"><h2>{t('Ringkasan B/L')}</h2>{bill.journeyId?<Link className="text-brand-500 text-sm" to={`/shipments/${bill.journeyId}?tab=bills`}>{t('Lihat pengiriman kapal')} →</Link>:(bill.vesselId || bill.vesselName) && <Link className="text-brand-500 text-sm" to={`/bl-register?${new URLSearchParams({...(bill.vesselId?{vesselId:bill.vesselId}:{vesselExact:bill.vesselName}),...(bill.voyageId?{voyageId:bill.voyageId}:bill.voyageNumber?{voyageExact:bill.voyageNumber}:{})})}`}>{t('Buka pengiriman')} →</Link>}</div>
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3 text-sm"><span>{t('Pelabuhan asal')}: <strong>{bill.portOfLoading || '—'}</strong></span><ArrowRight size={16} aria-hidden="true" /><span>{t('Pelabuhan tujuan')}: <strong>{bill.portOfDischarge || '—'}</strong></span></div>
      <dl className="bl-read-grid" style={{ paddingTop: 0 }}>
        <ReadField label="Nomor B/L">{bill.billNumber}</ReadField><ReadField label="Pelayaran">{bill.carrierName}</ReadField>
        <ReadField label="Kapal">{bill.vesselName}</ReadField><ReadField label="Voyage">{bill.voyageNumber}</ReadField>
        <ReadField label="Pengirim">{bill.shipperName}</ReadField><ReadField label="Penerima">{bill.consigneeName}</ReadField><ReadField label="Notify party">{bill.notifyPartyName}</ReadField><ReadField label="Vendor/JPT">{book.partyName}</ReadField>
      </dl>
    </section>
    <section className="bl-section"><div className="bl-section-heading"><h2>{t('Kontainer dalam B/L')} <span className="text-sm font-normal text-zinc-500">({containers.length})</span></h2></div><div className="bl-section-content">{bill.journeyId && !countsReady && (operations.error ? <Notice message={operations.error}/> : <p role="status" className="mb-3 text-sm text-zinc-500">{t(operations.loading || operations.loadedUrl !== countsUrl ? 'Memuat jumlah bonrate dan serah terima...' : 'Jumlah bonrate dan serah terima belum tersedia.')}</p>)}<DataTable mobileCards rows={containers} empty="Belum ada nomor kontainer pada B/L ini." columns={[{key:'number',label:'Nomor kontainer',primary:true},{key:'seal',label:'Segel'},{key:'size',label:'Ukuran'},{key:'bonrateCount',label:'Total Bonrate Sopir',render:countCell('bonrateCount')},{key:'handoverCount',label:'Total Serah Terima',render:countCell('handoverCount')}]}/></div></section>

  </section>;
}
