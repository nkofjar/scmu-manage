import { useState } from 'react';
import { Button } from '../../components/common';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import { useManualShipmentText } from './manualShipmentText.mjs';

// Enables DocumentPreview's PDF byte validation without recording any review.
const validatePreviewOnly = () => {};

export default function ShipmentBatchWorkspace({ paper, source, owner, children }) {
  const t = useManualShipmentText();
  const [panel, setPanel] = useState('data');
  const [preview, setPreview] = useState(null);
  const view = preview && preview.owner === owner && preview.sourceId === source?.id ? preview.view : 'paper';
  const show = next => {
    setPreview({ owner, sourceId:source?.id, view:next });
    setPanel('preview');
  };
  const parent = source?.splitSource;
  const originalId = view === 'parent' ? parent?.sessionId : source?.id;
  const originalName = view === 'parent' ? parent?.originalName : source?.originalName;
  return <div data-shipment-entry className="shipment-batch">
    <div className="shipment-batch__mobile shipment-batch__choices" role="group" aria-label={t('Panel editor pengiriman')}>
      {[['data', 'Sumber & Data'], ['preview', 'Pratinjau']].map(([key, label]) => <button key={key} type="button" aria-pressed={panel === key} onClick={() => setPanel(key)}>{t(label)}</button>)}
    </div>
    <div className="shipment-batch__columns" data-panel={panel}>
      <section className="shipment-batch__data" aria-label={t('Sumber & Data')}>
        <h3>{t('Sumber & Data')}</h3>
        {children(show)}
      </section>
      <section className="shipment-batch__preview" aria-label={t('Pratinjau')}>
        <div className="shipment-manual__header"><h3>{t('Packing List KANTOR C')}</h3><span className="shipment-batch__badge">{t('Draf')}</span></div>
        {view !== 'paper' && <Button variant="secondary" size="sm" type="button" onClick={() => show('paper')}>{t('Kembali ke draf KANTOR C')}</Button>}
        {view === 'paper' ? paper :
          originalId && <div className="shipment-batch__original" data-batch-original>
            <h4>{t(view === 'parent' ? 'PDF sumber sebelum dipisahkan' : 'Dokumen asli')}</h4>
            <p className="shipment-batch__muted">{t('Dokumen asli tidak berubah saat data dikoreksi.')}</p>
            <DocumentPreview key={`${view}:${originalId}`} endpoint={`/bl-imports/${encodeURIComponent(originalId)}/file`} name={originalName || t('Dokumen asli')} mimeType={source.mimeType} onPdfLoad={validatePreviewOnly}/>
          </div>}
      </section>
    </div>
  </div>;
}
