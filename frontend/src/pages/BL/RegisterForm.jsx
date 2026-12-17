import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import api from '../../api/client';
import { Button } from '../../components/common';
import { Notice } from '../../components/jpt/Workspace';
import { useBL } from '../../i18n/bl.mjs';
import { registerPayload, isRegisterArchived } from './registerModel.mjs';
import BLImport from './BLImport';
import VesselPicker from './VesselPicker';
import CargoMappingReview from './CargoMappingReview';
import {updateCargoMappingFields,applyCargoMappingImport} from './cargoMappingModel.mjs';

function Input({ label, value, onChange, type = 'text', required = false, children, ...props }) {
  const { t } = useBL();
  return <label className="block space-y-1.5"><span className="text-xs text-zinc-400">{t(label)}</span>{children || <input aria-label={t(label)} className="input-field" value={value ?? ''} type={type} required={required} {...props} onChange={event => onChange(event.target.value)} />}</label>;
}
function Group({ title, disabled, children, columns = 3 }) {
  const { t } = useBL();
  return <fieldset disabled={disabled} className="bl-form-group"><legend className="sr-only">{t(title)}</legend><h2>{t(title)}</h2><div className={`grid sm:grid-cols-2 ${columns === 3 ? 'xl:grid-cols-3' : ''} gap-4`}>{children}</div></fieldset>;
}
export default function RegisterForm({ initial, onSaved, formId, hideActions = false, onStateChange, readOnly = false, scopeGuard, journeyOrigin }) {
  const { t } = useBL(); const navigate = useNavigate(); const location = useLocation(); const generatedId = useId();
  const [form, setForm] = useState(() => initial ? structuredClone(initial) : { register: { dateMeaning: 'UNCONFIRMED' } });
  const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [conflict, setConflict] = useState(false);
  const [reading,setReading]=useState(false);const staged=useRef(null);
  useEffect(()=>{staged.current=form.importSessionId||null;},[form.importSessionId]);
  useEffect(()=>()=>{if(staged.current)void api.delete('/bl-imports/'+staged.current).catch(()=>{});},[]);
  const [success, setSuccess] = useState(location.state?.registerSaved ? 'Register berhasil disimpan.' : '');
  const [baseline,setBaseline]=useState(()=>JSON.stringify(form));
  const [uncertain,setUncertain]=useState(false);
  const pending=useRef(null),busy=useRef(false),alive=useRef(true),latest=useRef(null);
  latest.current={readOnly,scopeGuard};
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const active=()=>alive.current&&(!latest.current.scopeGuard||latest.current.scopeGuard());
  const dirty=JSON.stringify(form)!==baseline;
  useEffect(() => { onStateChange?.({ saving:saving||reading, conflict, dirty, uncertain, readOnly:readOnly||isRegisterArchived(form) }); }, [saving, reading, conflict, dirty, uncertain, readOnly, form.archived, onStateChange]);
  useEffect(()=>{if(!dirty&&!uncertain)return;const warn=event=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty,uncertain]);
  const disabled = saving || reading || conflict || uncertain || readOnly || isRegisterArchived(form);
  latest.current={...latest.current,disabled,form,conflict};
  const canEdit=()=>active()&&!busy.current&&!pending.current&&!latest.current.disabled&&latest.current.form===form;
  const update = (key, value) => {if(canEdit())setForm(previous => updateCargoMappingFields(previous,key,value));};
  const register = (key, value) => {if(canEdit())setForm(previous => ({ ...previous, register: { ...previous.register, [key]: value } }));};
  const confirmSave=async target=>{
    if(!target?.id)throw Error(t('Hasil simpan belum dapat dipastikan. Muat ulang hasil, jangan simpan ulang.'));
    const confirmed=(await api.get(`/bl-register/${encodeURIComponent(target.id)}`)).data;
    if(!active())return;
    const minimum=target.receiptVersion??(target.version==null?1:target.version+1);
    if(confirmed?.id!==target.id||!Number.isSafeInteger(confirmed.version)||confirmed.version<minimum||(confirmed.journeyId||confirmed.journey?.id||null)!==target.journeyId)throw Error(t('Data B/L tidak sesuai dengan pengiriman ini.'));
    setForm(structuredClone(confirmed));setBaseline(JSON.stringify(confirmed));staged.current=null;
    if(onSaved)await onSaved(confirmed);
    else if(!form.id)navigate(`/bl-register/${target.id}`,{replace:true,state:{registerSaved:true}});
    if(!active())return;
    pending.current=null;setUncertain(false);setSuccess('Register berhasil disimpan.');
  };
  const recover=async()=>{
    if(!active()||busy.current||!pending.current)return;
    busy.current=true;setSaving(true);setError('');
    try{await confirmSave(pending.current);}catch(err){if(active())setError(err.response?.data?.message||err.message);}
    finally{busy.current=false;if(active())setSaving(false);}
  };
  const save = async event => {
    event.preventDefault(); if (!canEdit()) return;
    let payload;try{payload=registerPayload(form);}catch(err){setError(err.message);return;}
    busy.current=true;setSaving(true);setError('');setSuccess('');
    let responded=false;
    const target={id:form.id||null,version:form.version,journeyId:form.journeyId||form.journey?.id||null};
    try {
      const response = form.id ? await api.put(`/bl-register/${encodeURIComponent(form.id)}`, payload) : await api.post('/bl-register', payload);
      responded=true;
      if(!active())return;
      const returnedId=response.data?.id||response.data?.data?.id;
      if(returnedId&&form.id&&returnedId!==form.id)throw Error(t('Data B/L tidak sesuai dengan pengiriman ini.'));
      target.id=returnedId||form.id;
      const receipt=response.data?.data||response.data;
      if(receipt?.id===target.id&&Number.isSafeInteger(receipt.version)&&receipt.version>0&&(target.version==null||receipt.version>=target.version)&&(receipt.journeyId||receipt.journey?.id||null)===target.journeyId)target.receiptVersion=receipt.version;
      pending.current=target;setUncertain(true);staged.current=null;
      await confirmSave(target);
    } catch (err) {
      if(!active())return;
      const status=err.response?.status;
      const stale=!responded&&status===409&&/changed|reload|version/i.test(err.response?.data?.message||'');
      setConflict(stale);
      if(responded||!status||status>=500){pending.current=target;setUncertain(true);setError(t('Hasil simpan belum dapat dipastikan. Muat ulang hasil, jangan simpan ulang.'));}
      else setError(stale?t('This record changed. Reload before editing again. Your unsaved values are retained.'):err.response?.data?.message||err.message);
    } finally { busy.current=false;if(active())setSaving(false); }
  };
  const fields = entries => entries.map(([key, label]) => {const followsJourney=key==='portOfLoading'&&!form.id&&!!journeyOrigin;return <Input key={key} label={label} value={followsJourney?journeyOrigin:form[key]} readOnly={followsJourney||key==='vesselName'&&!!form.vesselId||key==='voyageNumber'&&!!form.voyageId} maxLength={key === 'billNumber' ? 100 : 200} onChange={value => {if(!followsJourney)update(key,value);}} />;});
  const extraFields = entries => entries.map(([key, label]) => <Input key={key} label={label} value={form.register?.[key]} maxLength={key === 'additionalNotes' ? 2000 : 200} onChange={value => register(key, value)} />);
  return <form id={formId || generatedId} onSubmit={save} className="bl-editor space-y-4" data-bl-form>
    <Notice message={error} />
    {uncertain && <Button type="button" variant="secondary" disabled={saving||!pending.current?.id} onClick={recover}>{t('Muat ulang hasil simpan')}</Button>}
    {success && <p role="status" className="rounded-lg border border-emerald-600/40 bg-emerald-500/5 p-3 text-sm text-emerald-300">{t(success)}</p>}
    {isRegisterArchived(form) && <p role="status" className="text-amber-300 text-sm">{t('Register diarsipkan: hanya baca. Pulihkan dari daftar untuk mengubah data.')}</p>}
    {!form.id && <p className="rounded-lg border border-brand-500/20 bg-brand-500/5 p-3 text-sm text-zinc-300">{t('Isi pengiriman secara manual. Nomor B/L dan dokumen dapat dilengkapi kemudian.')}</p>}
    {form.id && <BLImport form={form} disabled={disabled} onBusy={setReading} onApply={patch=>{if(active()&&!busy.current&&!pending.current&&!latest.current.readOnly&&!latest.current.conflict&&!isRegisterArchived(latest.current.form))setForm(previous=>applyCargoMappingImport(previous,patch));}}/>}
    <fieldset disabled={disabled} className="bl-form-group"><VesselPicker form={form} disabled={disabled} onChange={next=>{if(canEdit())setForm(next);}}/></fieldset>
    <p className="rounded-lg bg-brand-500/5 p-3 text-sm">{t('Nomor B/L boleh kosong. Simpan pengiriman dan kumpulkan dokumen terlebih dahulu.')}</p>
    <Group title="Identitas pengiriman" disabled={disabled}>
      {fields([['billNumber', 'B/L number'], ['vesselName', 'Vessel'], ['voyageNumber', 'Voyage'], ['portOfLoading', 'Port of loading'], ['portOfDischarge', 'Port of discharge'], ['carrierName', 'Carrier']])}
    </Group>
    <Group title="Pihak terkait" disabled={disabled} columns={2}>
      {fields([['shipperName', 'Shipper'], ['consigneeName', 'Consignee'],['notifyPartyName','Notify party']])}
      {extraFields([['partyName', 'Vendor/JPT'], ['partyText', 'Pihak penanggung jawab']])}
    </Group>
    <Group title="Tanggal pengiriman" disabled={disabled}>
      <Input label="Tanggal penerbitan B/L" type="date" value={form.issueDate?.slice(0,10)} onChange={value=>update('issueDate',value||null)}/>
      <Input label="Tanggal muat di kapal" type="date" value={form.onBoardDate?.slice(0,10)} onChange={value=>update('onBoardDate',value||null)}/>
      <Input label="Tanggal keluar" type="date" value={form.register?.departureDate?.slice(0, 10)} onChange={value => register('departureDate', value || null)} />
      <Input label="Tanggal masuk" type="date" value={form.register?.arrivalDate?.slice(0, 10)} onChange={value => register('arrivalDate', value || null)} />
      <Input label="Date meaning"><select className="input-field" aria-label={t('Date meaning')} value={form.register?.dateMeaning || 'UNCONFIRMED'} onChange={event => register('dateMeaning', event.target.value)}>{['UNCONFIRMED', 'VESSEL', 'CONTAINER', 'DOCUMENT'].map(value => <option key={value} value={value}>{t(value)}</option>)}</select></Input>
    </Group>

    <details className="bl-section bl-extra" data-register-containers>
      <summary>{t('Kontainer dalam B/L')}<ChevronDown size={16}/></summary>
      <fieldset disabled={disabled} className="p-5 space-y-4"><p className="text-sm text-zinc-400">{t('Nomor kontainer, ukuran, dan segel mengikuti dokumen B/L. Packing List mitra berisi rincian tersendiri.')}</p>
        {(form.containers||[]).map((row,index)=><div key={index} className="grid sm:grid-cols-4 gap-3 border border-zinc-700 rounded-lg p-3">
          <Input label="Nomor kontainer" value={row.number} maxLength={50} onChange={value=>update('containers',form.containers.map((r,i)=>i===index?{...r,number:value.toUpperCase()}:r))}/>
          <Input label="Segel" value={row.seal} maxLength={100} onChange={value=>update('containers',form.containers.map((r,i)=>i===index?{...r,seal:value}:r))}/>
          <Input label="Ukuran"><select className="input-field" aria-label={t('Ukuran')} value={row.size||''} onChange={e=>update('containers',form.containers.map((r,i)=>i===index?{...r,size:e.target.value||null}:r))}><option value="">—</option>{['20','21','40'].map(n=><option key={n} value={n}>{n}′</option>)}</select></Input>
          <Input label="Tipe kontainer" value={row.containerType} maxLength={100} onChange={value=>update('containers',form.containers.map((r,i)=>i===index?{...r,containerType:value}:r))}/>
          <Input label="Uraian muatan" value={row.goodsDescription} maxLength={2000} onChange={value=>update('containers',form.containers.map((r,i)=>i===index?{...r,goodsDescription:value}:r))}/>
          <div className="flex items-end"><Button type="button" variant="secondary" onClick={()=>update('containers',form.containers.filter((_,i)=>i!==index))}>{t('Hapus kontainer')}</Button></div>
        </div>)}
        {!(form.containers||[]).length&&<p className="text-sm text-zinc-500">{t('Belum ada nomor kontainer pada B/L ini.')}</p>}
        <Button type="button" variant="secondary" onClick={()=>update('containers',[...(form.containers||[]),{number:'',seal:'',size:null,status:'REGISTERED'}])}>{t('Tambah kontainer')}</Button>
      </fieldset>
    </details>
    <CargoMappingReview fields={form} disabled={disabled} onChange={accepted=>update('cargoMappingAccepted',accepted)}/>
    {form.id && <fieldset disabled={disabled} className="bl-form-group"><Input label="Revision note" maxLength={3000} value={form.revisionNote} onChange={value => update('revisionNote', value)} /></fieldset>}
    {conflict && <Button type="button" variant="secondary" onClick={() => window.location.reload()}>{t('Reload record')}</Button>}
    {!hideActions && <div className="bl-form-actions border-t border-zinc-800 pt-4 flex flex-wrap items-center gap-3"><Button type="submit" disabled={disabled}>{t(saving ? 'Saving...' : 'Simpan pengiriman')}</Button><Link className="text-sm text-zinc-400" to="/bl-register">{t('Cancel')}</Link></div>}
  </form>;
}
