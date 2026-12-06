import { useCallback, useEffect, useId, useRef, useState } from 'react';
import api from '../../api/client';
import { Button } from '../../components/common';
import { Notice } from '../../components/jpt/Workspace';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import { useBL } from '../../i18n/bl.mjs';
import RegisterForm from './RegisterForm';
import { isRegisterArchived } from './registerModel.mjs';
import { billReviewStatus } from './billReviewStatus.mjs';

const originalCategories = new Set(['DRAFT', 'FINAL', 'LEGACY', 'BILL_OF_LADING']);
const ownerId = bill => bill?.journeyId || bill?.journey?.id || null;
const validVersion = version => Number.isSafeInteger(version) && version > 0;

// A new ownership/open scope disposes the whole editor, including retained handlers.
export default function BillReviewWorkspace({ journey, bill, initialBillId, onClose, onSaved }) {
  const rows = journey ? journey.bills || [] : bill?.id ? [bill] : [];
  const selected = initialBillId ?? (!journey ? bill?.id : null);
  const scope = JSON.stringify([journey?.id || null, selected, rows.map(row => row.id), Boolean(isRegisterArchived(journey || {}))]);
  const current = useRef(scope);
  current.current = scope;
  return <ReviewSession key={scope} journey={journey} bill={bill} rows={rows} initialBillId={selected} onClose={onClose} onSaved={onSaved} isCurrent={() => current.current === scope} />;
}

function ReviewSession({ journey, bill, rows, initialBillId, onClose, onSaved, isCurrent }) {
  const { t } = useBL();
  const formId = useId(), headingId = useId();
  const [selectedId, setSelectedId] = useState(initialBillId);
  const selectedRef = useRef(selectedId); selectedRef.current = selectedId;
  const [full, setFull] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true), [reload, setReload] = useState(0);
  const [sourceId, setSourceId] = useState(''), [tab, setTab] = useState('form'), [split, setSplit] = useState(46);
  const [formState, setFormState] = useState({}), stateRef = useRef({});
  const [prompt, setPrompt] = useState(null), pendingAction = useRef(null);
  const alive = useRef(true), epoch = useRef(0), panel = useRef(null);
  const currentProps = useRef(null); currentProps.current = { rows, journey, bill, onClose, onSaved, isCurrent };
  const active = () => alive.current && currentProps.current.isCurrent();
  const currentBill = () => active() && selectedRef.current === selectedId;
  const expectedOwner = journey?.id || ownerId(bill);
  const row = rows.find(item => item.id === selectedId);
  const readonly = isRegisterArchived(journey || {}) || isRegisterArchived(full || {}) || isRegisterArchived(row || {});
  const validFull = data => data?.id === selectedId && rows.some(item => item.id === data.id) && ownerId(data) === expectedOwner && (!data.journeyId || !data.journey?.id || data.journeyId === data.journey.id) && validVersion(data.version) && (row?.version == null || data.version >= row.version);
  useEffect(() => {
    alive.current = true;
    const opener = document.activeElement;
    panel.current?.focus();
    return () => { alive.current = false; epoch.current++; if(opener?.isConnected) opener.focus(); };
  }, []);
  useEffect(() => {
    const generation = ++epoch.current, controller = new AbortController();
    setFull(null); setSourceId(''); setError(''); setLoading(true);
    stateRef.current = {}; setFormState({}); setPrompt(null); pendingAction.current = null;
    if (!row || !selectedId || (journey && !journey.id)) {
      setError(t('Data B/L tidak sesuai dengan pengiriman ini.')); setLoading(false); return () => controller.abort();
    }
    (async () => {
      try {
        const data = (await api.get(`/bl-register/${encodeURIComponent(selectedId)}`, { signal: controller.signal })).data;
        if (!active() || generation !== epoch.current || selectedRef.current !== selectedId) return;
        if (!validFull(data)) throw Error(t('Data B/L tidak sesuai dengan pengiriman ini.'));
        setFull(data);
        setSourceId((data.files || []).find(file => originalCategories.has(file.category))?.id || '');
      } catch (err) {
        if (active() && generation === epoch.current && selectedRef.current === selectedId && err.code !== 'ERR_CANCELED') setError(err.response?.data?.message || err.message);
      } finally {
        if (active() && generation === epoch.current && selectedRef.current === selectedId) setLoading(false);
      }
    })();
    return () => { controller.abort(); epoch.current++; };
  }, [selectedId, reload]);
  const acceptState = useCallback(next => { stateRef.current = next; setFormState(next); }, []);
  const go = action => {
    if (!currentBill() || stateRef.current.saving) return;
    if (action.close) { currentProps.current.onClose?.(); return; }
    if (!currentProps.current.rows.some(item => item.id === action.id)) return;
    epoch.current++; selectedRef.current = action.id;
    setFull(null); setSourceId(''); setLoading(true); setPrompt(null);
    stateRef.current = {}; setFormState({}); setSelectedId(action.id);
  };
  const request = action => {
    if (!currentBill() || stateRef.current.saving) return;
    if (!action.close && action.id === selectedRef.current) return;
    if (stateRef.current.dirty || stateRef.current.uncertain) { setPrompt(action); return; }
    go(action);
  };
  const saved = async data => {
    if (!currentBill() || !validFull(data)) throw Error(t('Data B/L tidak sesuai dengan pengiriman ini.'));
    await currentProps.current.onSaved?.(data);
    if (!currentBill()) return;
    setFull(data);
    const action = pendingAction.current;
    pendingAction.current = null; setPrompt(null);
    // A confirmed save is the only path that bypasses the dirty prompt.
    if (action) { stateRef.current = {}; go(action); }
  };
  const handleKeyDown = event => {
    if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); if (prompt) { setPrompt(null); pendingAction.current = null; } else request({ close:true }); }
    if (event.key === 'Tab') {
      const focusable = [...(panel.current?.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],iframe,[tabindex="0"]') || [])].filter(node => node.getClientRects().length);
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  const files = (full?.files || []).filter(file => originalCategories.has(file.category));
  const source = files.find(file => file.id === sourceId);
  const index = rows.findIndex(item => item.id === selectedId);
  const locked = loading || !full || formState.saving || formState.conflict || formState.uncertain || readonly;
  return <div className="fixed inset-0 z-50 bg-zinc-950/80 p-0 sm:p-3" data-bill-review-workspace>
    <section ref={panel} data-mobile-tab={tab} role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1} onKeyDown={handleKeyDown} className="bill-review-shell bg-zinc-900 text-zinc-100 border border-zinc-700 rounded-none sm:rounded-xl h-full flex flex-col overflow-hidden">
      <style>{`.bill-review-shell :focus-visible{outline:2px solid #38bdf8;outline-offset:3px}.bill-review-shell ::selection{background:#155e75;color:#fff}.bill-review-body{display:flex;min-height:0;flex:1;overflow:hidden}.bill-review-original,.bill-review-form{min-width:0;overflow:auto;padding:1rem}.bill-review-original{width:var(--bill-review-split);border-right:1px solid #3f3f46}.bill-review-form{flex:1}.bill-review-mobile-tabs{display:none}@media(max-width:767px){.bill-review-body{display:block;overflow:auto}.bill-review-original,.bill-review-form{width:100%;overflow:visible;border-right:0}.bill-review-shell[data-mobile-tab="form"] .bill-review-original,.bill-review-shell[data-mobile-tab="original"] .bill-review-form{display:none}.bill-review-mobile-tabs{display:flex}.bill-review-resize{display:none}}`}</style>
      <header className="border-b border-zinc-700 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h2 id={headingId} className="font-semibold text-lg">{t('Periksa dan lengkapi B/L')}</h2><p className="text-sm text-zinc-300 break-words">{journey?.vesselName || full?.vesselName || bill?.vesselName || '—'} · {journey?.voyageNumber || full?.voyageNumber || bill?.voyageNumber || '—'}</p></div>
        <Button type="button" variant="secondary" disabled={formState.saving} onClick={() => request({close:true})}>{t('Tutup')}</Button>
      </header>
      <div className="border-b border-zinc-700 p-3 flex flex-wrap items-center gap-3">
        <label className="min-w-0 basis-full md:basis-0 md:flex-1 text-sm">{t('B/L dalam pengiriman')}<select className="input-field mt-1" aria-label={t('B/L dalam pengiriman')} value={selectedId || ''} disabled={formState.saving} onChange={event => request({id:event.target.value})}>{!row && <option value="">—</option>}{rows.map((item,i) => <option key={item.id} value={item.id}>{item.billNumber || `${t('B/L tanpa nomor')} ${i+1}`}</option>)}</select></label>
        <Button type="button" variant="secondary" disabled={index<=0 || formState.saving} onClick={() => request({id:rows[index-1]?.id})}>{t('B/L sebelumnya')}</Button>
        <span className="text-sm tabular-nums">{index<0?0:index+1} / {rows.length}</span>
        <Button type="button" variant="secondary" disabled={index<0 || index>=rows.length-1 || formState.saving} onClick={() => request({id:rows[index+1]?.id})}>{t('B/L berikutnya')}</Button>
      </div>
      <div className="bill-review-mobile-tabs border-b border-zinc-700 p-2 gap-2" role="tablist" aria-label={t('Tampilan B/L')}>{[['original','Dokumen sumber'],['form','Rincian B/L']].map(([key,label]) => <button type="button" key={key} role="tab" aria-selected={tab===key} className="px-4 py-2 rounded-lg border border-zinc-600" onClick={() => setTab(key)}>{t(label)}</button>)}</div>
      <div className="bill-review-resize px-4 pt-2"><label className="text-xs text-zinc-300 flex items-center gap-3">{t('Lebar dokumen asli')}<input type="range" min="30" max="65" value={split} aria-label={t('Lebar dokumen asli')} onChange={event => setSplit(Number(event.target.value))} /></label></div>
      <div className="px-4"><Notice message={error}/>{error && <Button type="button" variant="secondary" onClick={() => {if(currentBill())setReload(value=>value+1);}}>{t('Muat ulang data')}</Button>}</div>
      {loading && <p role="status" className="p-5 text-sm">{t('Memuat B/L lengkap…')}</p>}
      {!loading && full && <div className="bill-review-body" style={{'--bill-review-split':`${split}%`}} data-mobile-tab={tab}>
        <aside className="bill-review-original" aria-label={t('Dokumen asli')} style={undefined}>
          <h3 className="font-semibold mb-3">{t('Dokumen asli')}</h3>
          {files.length>0 ? <><label className="block text-sm mb-3">{t('Dokumen sumber')}<select aria-label={t('Dokumen sumber')} className="input-field mt-1" value={sourceId} onChange={event => setSourceId(event.target.value)}>{files.map(file => <option key={file.id} value={file.id}>{file.originalName || file.id} · {t(file.category)}</option>)}</select></label>{source && <DocumentPreview key={`${full.id}:${source.id}`} endpoint={`/bl-register/${encodeURIComponent(full.id)}/files/${encodeURIComponent(source.id)}`} name={source.originalName} mimeType={source.mimeType}/>}</> : <p className="text-sm text-zinc-300">{t('Belum ada dokumen asli. Form tetap dapat diisi manual.')}</p>}
          <p className="text-xs text-zinc-300 mt-4">{t('Dokumen asli tidak diubah oleh koreksi form.')}</p>
        </aside>
        <main className="bill-review-form" aria-label={t('Rincian B/L')}>
          <p role="status" className="text-sm text-zinc-300 mb-4">{t(billReviewStatus(readonly ? {...full, archived:true} : full).label)}</p>
          {readonly && <p className="text-sm text-amber-300 mb-4">{t('Register diarsipkan: hanya baca. Pulihkan dari daftar untuk mengubah data.')}</p>}
          <RegisterForm key={selectedId} initial={full} formId={formId} hideActions readOnly={readonly} scopeGuard={currentBill} onStateChange={acceptState} onSaved={saved}/>
        </main>
      </div>}
      {prompt && <div role="alertdialog" aria-label={t('Perubahan belum disimpan')} className="border-t border-amber-600 p-4 space-y-3 bg-zinc-900"><p className="text-sm">{t(formState.uncertain?'Hasil simpan belum dapat dipastikan. Muat ulang hasil, jangan simpan ulang.':'Perubahan belum disimpan')}</p><div className="flex flex-wrap gap-3"><Button type="submit" form={formId} disabled={locked} onClick={() => {if(currentBill()&&!locked)pendingAction.current=prompt;}}>{t('Simpan B/L')}</Button><Button type="button" variant="secondary" disabled={formState.saving||formState.uncertain} onClick={() => {if(!stateRef.current.saving&&!stateRef.current.uncertain){pendingAction.current=null;go(prompt);}}}>{t('Buang perubahan')}</Button><Button type="button" variant="secondary" onClick={() => {pendingAction.current=null;setPrompt(null);}}>{t('Tetap mengedit')}</Button></div></div>}
      <footer className="border-t border-zinc-700 p-3 flex flex-wrap gap-3 items-center">
        <Button type="submit" form={formId} disabled={locked} onClick={() => {pendingAction.current=null;}}>{t(formState.saving?'Saving...':'Simpan B/L')}</Button>
        <Button type="submit" form={formId} disabled={locked||index<0||index>=rows.length-1} onClick={() => {if(currentBill()&&!locked)pendingAction.current={id:rows[index+1]?.id};}}>{t('Simpan & lanjut')}</Button>
        <span role="status" className="text-xs text-zinc-300">{t(formState.dirty?'Perubahan belum disimpan':'Tidak ada perubahan belum disimpan')}</span>
      </footer>
    </section>
  </div>;
}
