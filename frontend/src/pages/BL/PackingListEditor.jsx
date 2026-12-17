import { useId, useLayoutEffect, useRef, useState } from 'react';
import api from '../../api/client';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import { useLanguage } from '../../i18n/LanguageContext';
import { packingEditorText } from './packingListEditorText.mjs';
import { cleanDraft, editableDraft, editorFiles, editorLocked, editorPaper, editorSignature, emptyGroup, emptyItem, fillPackingDraftBlanks, invalidQuantity, legacyPackingOnly,
  compatibleLocalSource, filename, initialEditor, isPreviewableLocal, localFingerprint, localMime, matchesWrite, packingModes, savedReceipt, sourceFiles, validBill, validExtraction, versioned, writeSource } from './packingListEditorModel.mjs';
import './packingListEditor.css';

const billPath = id => `/bl-register/${encodeURIComponent(id)}`;
const message = error => error?.response?.data?.message || error?.message;
const statusOf = error => error?.response?.status;

const note = (key,detail) => ({key,detail: typeof detail === 'string' ? detail : ''});
const action = (label, handler, props = {}) => <button type="button" onClick={handler} {...props}>{label}</button>;
const replaceAt = (array, index, value) => array.map((item,i) => i === index ? value : item);

export default function PackingListEditor(props) {
  if (!props.bill?.id) return null;
  // Key by the exact B/L and voyage owner. A late callback must never address another B/L.
  return <PackingEditorSession key={JSON.stringify([props.bill.id, props.bill.journeyId || props.bill.journey?.id || null])} {...props}/>;
}

function PackingEditorSession({ bill, readOnly, onChanged, onClose, onPrint, closeRequestRef, renderLegacy, legacyBusy, legacyGuardRef }) {
  const { language } = useLanguage(), text = packingEditorText(language);
  const headingId = useId(), fileId = useId(), fileInput = useRef(null);
  const latest = useRef({});
  latest.current = { bill, readOnly, onChanged, onClose, onPrint, legacyBusy };
  const active = useRef(true);
  const [view, setView] = useState(() => {
    const {draft,source} = initialEditor(bill);
    return {base:bill,draft,source,mode:source.mode,selection:null,local:null,proposal:null,issues:[],dirty:false,
      receipt:savedReceipt(bill) ? bill : null, pending:null, busy:null, problem:null, prompt:null, stale:null};
  });
  const state = useRef(view);
  // Keep mutations and guards synchronous even before React paints disabled controls.
  const update = change => {
    const previous = state.current;
    const next = {...previous, ...(typeof change === 'function' ? change(previous) : change)};
    state.current = next;
    setView(next);
    return next;
  };
  const locked = () => latest.current.readOnly || editorLocked(latest.current.bill) || editorLocked(state.current.base);
  const legacyOnly = () => legacyPackingOnly(latest.current.bill) && !state.current.receipt;
  const externalVersion = current => versioned(latest.current.bill.version) && latest.current.bill.version > current.base.version;
  const canEdit = () => active.current && !locked() && !legacyOnly() && !latest.current.legacyBusy?.current && !['save','reload'].includes(state.current.busy?.kind) && state.current.prompt?.kind !== 'close';
  const canWrite = current => canEdit() && !current.busy && !current.stale && !current.pending && !externalVersion(current) && versioned(current.base.version);
  const missingSource = ({source,base}) => source.mode!=='MANUAL' && !source.sessionId && (
    !source.fileId || !(source.previewVersion===base.version || source.hash) ||
    !sourceFiles(editorFiles(base),source.mode).some(file=>file.id===source.fileId));
  const canSave = current => canWrite(current) && !current.prompt && !current.proposal && current.source.mode === current.mode && !current.local?.unapplied &&
    !missingSource(current) && (!current.selection || current.selection === current.source.fileId) && (current.dirty || !current.receipt);
  const canPrint = current => active.current && !locked() && !latest.current.legacyBusy?.current && !current.busy && !current.pending && !current.stale && !current.dirty && !current.prompt && !current.proposal &&
    !externalVersion(current) && current.mode === current.source.mode && (!current.selection || current.selection === current.source.fileId) && !current.local?.unapplied && current.receipt;

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const legacyPaused = current => Boolean(current.busy || current.dirty || current.pending || current.stale || current.local || current.proposal || current.prompt || current.mode !== current.source.mode || current.selection && current.selection !== current.source.fileId);
  useLayoutEffect(() => {
    if (!legacyGuardRef) return;
    const guard = () => active.current && !locked() && !legacyPaused(state.current);
    legacyGuardRef.current = guard;
    return () => { if (legacyGuardRef.current === guard) legacyGuardRef.current = null; };
  }, [legacyGuardRef]);

  // Parent may get a new version while this editor stays mounted. Keep draft edits
  // visible; do not issue a write until a read can rebase without a competing PL revision.
  useLayoutEffect(() => {
    const current = state.current;
    if (externalVersion(current) && !legacyPaused(current) && editorSignature(bill) === editorSignature(current.base)) {
      const {draft,source} = initialEditor(bill);
      update({base:bill,draft,source,mode:source.mode,selection:null,receipt:savedReceipt(bill) ? bill : null});
      return;
    }
    if (current.busy?.kind === 'source' && (locked() || externalVersion(current))) update({busy:null,proposal:null,prompt:null});
    if (externalVersion(current) && !current.pending && !current.stale) update({stale:'version',proposal:null,prompt:null,problem:note('stale')});
  }, [bill.version, bill.archivedAt, bill.archived, bill.deleted, bill.deletedAt, bill.registerData, bill.journey, bill.jobStatus, bill.job?.status, bill.shipment, readOnly]);

  function requestClose() {
    const current = state.current;
    if (!active.current || ['save','reload','print'].includes(current.busy?.kind)) return;
    if (current.prompt?.kind==='close') return;
    if (current.dirty || current.pending || current.local || current.proposal || current.mode !== current.source.mode || current.selection && current.selection !== current.source.fileId) update({prompt:{kind:'close'}});
    else latest.current.onClose?.();
  }
  useLayoutEffect(() => {
    if (!closeRequestRef) return;
    closeRequestRef.current = requestClose;
    return () => { if (closeRequestRef.current === requestClose) closeRequestRef.current = null; };
  }, [closeRequestRef]);

  const changeDraft = change => {
    if (!canEdit() || state.current.prompt?.kind === 'replace') return;
    update(current => ({draft:change(current.draft),dirty:true,...(!current.stale && !current.pending ? {problem:null} : {})}));
  };
  const changeGroup = (index,change) => changeDraft(draft => ({...draft,groups:replaceAt(draft.groups,index,change(draft.groups[index]))}));
  const changeItem = (group,index,change) => changeGroup(group,row => ({...row,items:replaceAt(row.items,index,change(row.items[index]))}));

  function chooseMode(mode) {
    if (!canEdit() || state.current.mode === mode || state.current.prompt) return;
    update(current => ({mode,selection:null,local:null,proposal:null,issues:[],busy:null,
      ...(!current.stale && !current.pending ? {problem:null} : {}),
      ...(mode === 'MANUAL' && current.source.mode !== mode ? {source:{mode},dirty:true} : {}),
    }));
  }

  function pickSaved(id,mode) {
    if (!canEdit() || state.current.mode !== mode || state.current.prompt) return;
    update(current => ({selection:id,local:null,proposal:null,issues:[],busy:null,...(!current.stale && !current.pending ? {problem:null} : {})}));
  }

  async function extract({file,stored},mode) {
    const current = state.current;
    if (!canWrite(current) || current.mode !== mode || current.prompt || (!file && !stored)) return;
    if (file && !compatibleLocalSource(file,mode)) { update({problem:note(mode === 'PDF' ? 'pdfExtension' : 'excelExtension')}); return; }
    if (file && file.size > 5*1024*1024) { update({problem:note('fileTooLarge')}); return; }
    if (stored && !sourceFiles(editorFiles(current.base),mode).some(row => row.id === stored.id)) return;
    const task = {kind:'source'}, {base} = current;
    const here = () => active.current && state.current.busy === task && !locked() && !externalVersion(state.current);
    update({busy:task,proposal:null,issues:[],problem:null, ...(file ? {local:{file,unapplied:true},selection:null} : {local:null,selection:stored.id})});
    try {
      let body = {mode,version:base.version,sourceFileId:stored?.id};
      if (file) {
        body = new FormData();
        body.append('mode',mode); body.append('version',base.version); body.append('file',file);
      }

      const [response,sourceHash] = await Promise.all([api.post(`${billPath(base.id)}/packing-editor/source`,body),file && localFingerprint(file)]);
      const result = response.data;
      if (!here()) return;
      if (!validExtraction(result,base,mode,file,stored?.id)) { update({problem:note('invalidSource')}); return; }
      update({proposal:{draft:editableDraft(result.draft),source:result.source,sourceHash},issues:result.issues.filter(Boolean)});
    } catch (error) {
      if (!here()) return;
      update({problem:note('sourceError',message(error))});
    } finally {
      if (active.current && state.current.busy === task) update({busy:null});
    }
  }

  function apply(proposal, confirmation) {
    const current = state.current;
    if (!canWrite(current) || !proposal || current.proposal !== proposal || (confirmation ? current.prompt !== confirmation || confirmation.kind!=='replace' : current.prompt)) return;
    const sameOriginal=Boolean(current.source.retryHash && current.source.retryHash===(proposal.source.previewHash || proposal.sourceHash));
    const draft = confirmation ? proposal.draft : sameOriginal ? current.draft : fillPackingDraftBlanks(current.draft,proposal.draft);
    update({draft,source:proposal.source,dirty:true,proposal:null,prompt:null,problem:null,
      local:current.local ? {...current.local,unapplied:false,sourceHash:proposal.sourceHash} : null});
  }

  function requestReplacement(proposal) {
    const current = state.current;
    if (canWrite(current) && current.proposal === proposal && !current.prompt) update({prompt:{kind:'replace'}});
  }

  const taskIs = task => active.current && state.current.busy === task;
  async function reconcile(task, job) {
    const current = state.current, base = job?.base || current.base;
    const fail = note(job ? 'uncertain' : 'stale');
    let fresh;
    try {
      fresh = (await api.get(billPath(base.id))).data;
      if (!taskIs(task)) return;
      if (!validBill(fresh,base) || fresh.version < base.version || (externalVersion(current) && fresh.version < latest.current.bill.version)) {
        update({stale:job ? 'commit' : 'version',problem:{...fail,detail:text('badRead')}});
        return;
      }
    } catch (error) {
      if (taskIs(task)) update({stale:job ? 'commit' : 'version',problem:{...fail,detail:message(error) || text('badRead')}});
      return;
    }
    const confirmed = job && matchesWrite(fresh,job);
    const unchanged = editorSignature(fresh) === editorSignature(base);
    if (!confirmed && (!unchanged || job?.response || (job && fresh.version > base.version))) {
      // A later version without our exact receipt cannot prove a failed write.
      update({stale:'conflict',problem:note('outdated')});
      return;
    }
    if (confirmed) {
      // Do not discard edits entered while a previous readback was unavailable.
      const keepChanges = job.verified ? current.dirty : current.draft !== job.editorDraft || current.source !== job.editorSource;
      const saved = initialEditor(fresh);
      update({base:fresh,receipt:fresh,pending:job,dirty:keepChanges,proposal:null,prompt:null,stale:null,problem:null,
        ...(keepChanges ? { ...(!job.verified && current.source === job.editorSource ? {source:saved.source,local:null,selection:null} : {}) } :
          {draft:saved.draft,source:saved.source,mode:saved.source.mode,local:null,selection:null}),
      });
      job.verified = true;
    } else {
      // A same-version read is not proof that a timed-out write cannot still commit.
      // Only known pre-write rejection/external refresh may unlock without a receipt.
      if (job) { update({stale:'commit',problem:note('uncertain')}); return; }
      // Uploaded extraction sessions are bound to the version used to read them.
      const supersededSession = current.source.sessionId && fresh.version !== base.version;
      update({base:fresh,receipt:savedReceipt(fresh) ? fresh : null,stale:null,proposal:null,prompt:null,
        ...(supersededSession ? {source:initialEditor(fresh).source,local:current.local ? {...current.local,unapplied:true} : null,problem:note('reread')} : {problem:null}),
      });
    }
    try {
      if (!taskIs(task)) return;
      await latest.current.onChanged?.(fresh);
      if (taskIs(task)) update({pending:null});
    } catch (error) {
      if (taskIs(task)) update({stale:confirmed ? 'commit' : 'version',problem:note('parentFailed',message(error))});
    }
  }

  async function save(snapshot) {
    const current = state.current;
    if (snapshot !== current || !canSave(current)) return;
    const {base,draft,source} = current;
    if (draft.groups.some(group=>group.items.some(item=>invalidQuantity(item.quantity)))) { update({problem:note('quantityError')}); return; }
    const task = {kind:'save'};
    const job = {base,request:{version:base.version,source:writeSource(source),draft:cleanDraft(draft)},sourceName:source.name,sourceHash:current.local?.sourceHash,editorDraft:draft,editorSource:source};
    update({busy:task,problem:null,prompt:null});
    try {
      try {
        const written = (await api.put(`${billPath(base.id)}/packing-editor`,job.request)).data;
        if (!taskIs(task)) return;
        // Only accept a scoped matching acknowledgment; still read independently.
        if (written && matchesWrite(written,{...job,response:written})) job.response = written;
      } catch (error) {
        if (!taskIs(task)) return;
        const status = statusOf(error);
        if ([404,409,410].includes(status) && error.response.data?.editorSourceRetry === true) {
          update({source:{mode:source.mode,retryHash:source.previewHash||job.sourceHash||source.hash},selection:source.fileId||null,local:null,dirty:true,problem:note('sourceRetry',message(error))});
          return;
        }
        // Only the route's explicit input-validation marker proves a 4xx
        // validation reply was rejected before writing. Keep uncertain outcomes fenced.
        if (status === 409 || ([400,422].includes(status) && error.response.data?.editorValidation === true)) {
          update(status === 409 ? {stale:'version',problem:note('stale',message(error))} : {problem:note('validation',message(error))});
          return;
        }
      }
      if (!taskIs(task)) return;
      update({pending:job,stale:'commit'});
      await reconcile(task,job);
    } finally {
      if (taskIs(task)) update({busy:null});
    }
  }

  async function reload(snapshot) {
    const current = state.current;
    if (!active.current || snapshot !== current || current.busy || (!current.stale && !current.pending && versioned(current.base.version))) return;
    const task = {kind:'reload'};
    update({busy:task,problem:null,prompt:null});
    try { await reconcile(task,current.pending); }
    finally { if (taskIs(task)) update({busy:null}); }
  }

  async function print(snapshot) {
    const current = state.current;
    if (snapshot !== current || !canPrint(current) || !latest.current.onPrint) return;
    const task = {kind:'print'};
    update({busy:task,problem:null});
    try { await latest.current.onPrint(current.receipt); }
    catch (error) { if (taskIs(task)) update({problem:note('printFailed',message(error))}); }
    finally { if (taskIs(task)) update({busy:null}); }
  }

  const [panel,setPanel] = useState('data'), [preview,setPreview] = useState('output'), [originalChoice,setOriginalChoice] = useState(null);
  const { base,draft,source,mode,proposal,local,issues,busy,prompt,problem } = view;
  const files = editorFiles(base), candidates = sourceFiles(files, mode);
  const selected = candidates.find(file => file.id === view.selection) || candidates.find(file => file.id === source.fileId) || candidates[0];
  const defaultOriginal = selected || files.find(file => file.id === source.fileId) || files[0];
  const original = files.find(file => file.id === originalChoice?.id);
  const previewFile = originalChoice?.local;
  const localOption = local?.file || previewFile;
  const displayedName = local?.file.name || filename(selected) || (mode === source.mode ? source.name : '') || text('noFile');
  const readLocked = locked(), legacy = legacyOnly(), stale = Boolean(view.stale || view.pending || externalVersion(view) || !versioned(base.version));
  const fieldsDisabled = readLocked || legacy || Boolean(legacyBusy?.current) || ['save','reload'].includes(busy?.kind) || Boolean(prompt);
  const sourceDisabled = fieldsDisabled;
  const isSaved = Boolean(view.receipt && !view.dirty && !stale && !legacyBusy?.current);
  const blockedSource = Boolean(proposal || mode !== source.mode || local?.unapplied || missingSource(view) || (view.selection && view.selection !== source.fileId));
  const caption = [base.billNumber || base.registerNumber ? `B/L ${base.billNumber || base.registerNumber}` : '', base.vesselName || base.journey?.vesselName, base.voyageNumber || base.journey?.voyageNumber].filter(Boolean).join(' · ');
  const field = (key,value,change,placeholder) => <label><span>{text(key)}</span><input value={value} onChange={event => change(event.target.value)} placeholder={placeholder} inputMode={key === 'quantity' ? 'decimal' : undefined} aria-invalid={key === 'quantity' && invalidQuantity(value) || undefined}/></label>;
  const choice = (key,value,current,handler,disabled) => action(text(key),handler,{'aria-pressed':value===current,disabled});

  return <section className="pl-editor" aria-labelledby={headingId}>
    <div className="pl-editor__crumb">{text('shipments')} / {text('register')} / <b>Packing List</b></div>
    <header className="pl-editor__heading"><div><h2 id={headingId}>{text('title')}</h2>{caption && <p>{caption}</p>}</div><span className="pl-editor__badge" data-saved={isSaved}>{text(stale ? 'staleBadge' : readLocked ? 'readOnly' : legacy ? 'legacyStatus' : isSaved ? 'saved' : 'draft')}</span></header>
    <div className="pl-editor__mobile" role="group" aria-label={text('panels')}>{choice('data','data',panel,()=>setPanel('data'))}{choice('preview','preview',panel,()=>setPanel('preview'))}</div>
    <div className="pl-editor__workspace" data-panel={panel}>
      <section className="pl-editor__data" aria-label={text('sourceData')}>
        <h3>{text('sourceData')}</h3>
        {legacy ? <p className="pl-editor__hint">{text('legacyHelp')}</p> : <><h4>{text('source')}</h4>
        <div className="pl-editor__choices" role="group" aria-label={text('source')}>{packingModes.map(value => <button key={value} type="button" aria-pressed={mode===value} disabled={sourceDisabled} onClick={()=>chooseMode(value)}>{text(value)}</button>)}</div>
        {mode !== 'MANUAL' && <>
          <div className="pl-editor__file">
            <div><h4>{displayedName}</h4><p>{text(busy?.kind === 'source' ? 'reading' : local ? 'selectedFile' : selected ? 'savedFile' : 'chooseSource')}</p></div>
            <div className="pl-editor__file-actions">
              {selected && action(text('readSaved'),()=>extract({stored:selected},mode),{disabled:sourceDisabled||stale||Boolean(busy)})}
              {action(text(mode === 'EXCEL' ? (local||selected?'changeExcel':'pickExcel') : (local||selected?'changePdf':'pickPdf')),()=>{if (canWrite(state.current) && state.current.mode === mode) fileInput.current?.click();},{disabled:sourceDisabled||stale||Boolean(busy)})}
              <input id={fileId} ref={fileInput} type="file" hidden aria-label={text('chooseSource')} disabled={sourceDisabled||stale||Boolean(busy)} accept={mode==='PDF' ? '.pdf,application/pdf' : '.xlsx'} onChange={event=>{const file=event.target.files[0];event.target.value='';if(file) void extract({file},mode);}}/>
            </div>
          </div>
          {candidates.length > 1 && <label className="pl-editor__select"><span>{text('savedFile')}</span><select value={selected?.id || ''} disabled={sourceDisabled} onChange={event=>pickSaved(event.target.value,mode)}>{candidates.map(file=><option key={file.id} value={file.id}>{filename(file)}</option>)}</select></label>}
        </>}
        <p className="pl-editor__hint">{text(mode === 'EXCEL' ? 'excelHelp' : mode === 'PDF' ? 'pdfHelp' : 'manualHelp')}</p></>}
        {issues.length > 0 && <ul className="pl-editor__notice" role="status">{issues.map((issue,index)=><li key={index}>{issue}</li>)}</ul>}
        {proposal && <div className="pl-editor__notice"><p>{text('suggestions')}</p>{prompt?.kind === 'replace' ? <div role="alert"><p>{text('replaceHint')}</p><div className="pl-editor__actions">{action(text('cancel'),()=>{if (state.current.prompt === prompt) update({prompt:null});})}{action(text('replace'),()=>apply(proposal,prompt),{disabled:readLocked||stale,className:'pl-editor__primary'})}</div></div> : <div className="pl-editor__actions">{action(text('apply'),()=>apply(proposal),{disabled:sourceDisabled||stale||Boolean(busy)})}{action(text('replaceAll'),()=>requestReplacement(proposal),{disabled:sourceDisabled||stale||Boolean(busy)})}{action(text('ignore'),()=>{if(canWrite(state.current) && !state.current.prompt && state.current.proposal===proposal) update({proposal:null,issues:[],mode:state.current.source.mode,selection:null,local:state.current.local?.unapplied ? null : state.current.local});},{disabled:sourceDisabled||stale||Boolean(busy)})}</div>}</div>}
        {renderLegacy?.(legacyPaused(view))}
        <fieldset className="pl-editor__fields" disabled={fieldsDisabled}>
          <h4>{text('parties')}</h4>
          <div className="pl-editor__grid pl-editor__parties">
            {field('sender',draft.sender,value=>changeDraft(current=>({...current,sender:value})))}
            {field('recipient',draft.groups[0].recipient,value=>changeGroup(0,group=>({...group,recipient:value})))}
          </div>
          <h4>{text('cargo')}</h4>
          {draft.groups.map((group,index)=><div className="pl-editor__group" key={index}>
            {draft.groups.length>1 && <div className="pl-editor__group-head"><h5>{text('group')} {index+1}</h5>{action('×',()=>changeDraft(current=>({...current,groups:current.groups.filter((_,i)=>i!==index)})),{'aria-label':text('removeGroup')})}</div>}
            {index>0 && field('recipient',group.recipient,value=>changeGroup(index,row=>({...row,recipient:value})))}
            <div className="pl-editor__grid pl-editor__containers">
              {['containerNumber','seal','containerType'].map(key=><div key={key}>{field(key,group[key],value=>changeGroup(index,row=>({...row,[key]:value})))}</div>)}
            </div>
            {group.items.map((item,row)=><div className="pl-editor__grid pl-editor__item" key={row}>
              {['description','quantity','unit'].map(key=><div key={key}>{field(key,item[key],value=>changeItem(index,row,old=>({...old,[key]:value})),key==='quantity'?'—':undefined)}</div>)}
              {action('×',()=>changeGroup(index,current=>({...current,items:current.items.length>1 ? current.items.filter((_,i)=>i!==row) : [emptyItem()]})),{'aria-label':text('removeItem')})}
            </div>)}
            {action(text('addItem'),()=>changeGroup(index,current=>({...current,items:[...current.items,emptyItem()]})),{className:'pl-editor__add'})}
          </div>)}
          {action(text('addGroup'),()=>changeDraft(current=>({...current,groups:[...current.groups,emptyGroup()]})),{className:'pl-editor__add'})}
        </fieldset>
      </section>
      <section className="pl-editor__preview" aria-label={text('preview')}>
        <header><div><h3>{text('preview')}</h3><p>{text('live')}</p></div><div className="pl-editor__views" role="group" aria-label={text('views')}>
          {choice('output','output',preview,()=>setPreview('output'))}{choice('original','original',preview,()=>{setPreview('original');setOriginalChoice(local ? {local:local.file} : {id:defaultOriginal?.id});})}
        </div></header>
        <div className="pl-editor__tray">
          {preview === 'output' ? <><iframe data-packing-editor-paper className="pl-editor__paper" title={text('paperTitle')} sandbox="" tabIndex={-1} srcDoc={editorPaper(base,draft,text(isSaved?'savedMark':'draftMark'))}/><p className="pl-editor__paper-caption">{text('paperHint')}</p></> : <div className="pl-editor__original">
            {(localOption || files.length>1 || (!original && files.length>0)) && <label className="pl-editor__select"><span>{text('originalFile')}</span><select value={previewFile ? '' : (original?.id || '')} onChange={event=>setOriginalChoice(event.target.value ? {id:event.target.value} : {local:localOption})}>{localOption ? <option value="">{localOption.name}</option> : !original && <option value="" disabled>{text('noFile')}</option>}{files.map(file=><option key={file.id} value={file.id}>{filename(file)}</option>)}</select></label>}
            {previewFile ? (isPreviewableLocal(previewFile) ? <DocumentPreview key={previewFile.name} localFile={previewFile} name={previewFile.name} mimeType={localMime(previewFile)}/> : <p>{previewFile.name} · {text('selectedFile')}</p>) : original ? <DocumentPreview key={original.id} endpoint={`${billPath(base.id)}/files/${encodeURIComponent(original.id)}`} name={filename(original)} mimeType={original.mimeType || (sourceFiles([original],'PDF').length ? 'application/pdf' : undefined)}/> : <p>{text('noOriginal')}</p>}
          </div>}
        </div>
      </section>
    </div>
    <footer className="pl-editor__footer">
      <div className="pl-editor__status">
        {problem ? <p role="alert">{text(problem.key)} {problem.detail}</p> : <p role="status">{text(busy?.kind==='save'?'saving':busy?.kind==='reload'?'refreshing':stale?'stale':readLocked?'readOnlyStatus':legacy?'legacyStatus':blockedSource?'noSourceSave':isSaved?'confirmed':'unsaved')}</p>}
        {prompt?.kind === 'close' && <div role="alert"><p>{text('discardHint')}</p><div className="pl-editor__actions">{action(text('cancel'),()=>{if(state.current.prompt===prompt)update({prompt:null});})}{action(text('discard'),()=>{if(active.current && state.current.prompt===prompt){update({prompt:null});latest.current.onClose?.();}})}</div></div>}
      </div>
      <div className="pl-editor__actions">
        {onClose && action(text('close'),requestClose,{disabled:['save','reload','print'].includes(busy?.kind)})}
        {stale && action(text('reload'),()=>reload(view),{disabled:Boolean(busy)})}
        {onPrint && view.receipt && action(text('print'),()=>print(view),{disabled:!canPrint(view)})}
        {!legacy && action(text('save'),()=>save(view),{className:'pl-editor__primary',disabled:!canSave(view)||readLocked||stale})}
      </div>
    </footer>
  </section>;
}
