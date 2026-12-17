import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import api from '../../api/client';
import { useLanguage } from '../../i18n/LanguageContext';
import { Notice } from './Workspace';

const loading = { loading: true };
export default function DocumentPreview({ endpoint, localFile, name, mimeType, onPdfLoad }) {
  const { t } = useLanguage();
  const strictPdf = Boolean(onPdfLoad);
  const source = useMemo(() => ({endpoint, localFile, mimeType, strictPdf}), [endpoint, localFile, mimeType, strictPdf]);
  const [result, setResult] = useState(null);
  const preview = result?.source === source ? result : loading;
  const live = useRef(null);
  live.current = {source, preview, onPdfLoad};
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [zoom,setZoom]=useState(100),[rotation,setRotation]=useState(0);
  const failure = () => ({source, loading:false, error:true});
  useEffect(() => {
    const controller = new AbortController();
    let active = true; let url;
    setResult(null);
    setZoom(100);setRotation(0);
    (async () => {
      try {
        const blob = localFile || (await api.get(endpoint, { responseType: 'blob', signal: controller.signal })).data;
        const type = mimeType || blob.type;
        // Never let an HTML/JSON/error blob override its type and count as a reviewed PDF.
        if (strictPdf && (type !== 'application/pdf' || !(blob instanceof Blob) || !(await blob.slice(0, 5).text()).startsWith('%PDF-'))) throw Error('Invalid PDF response');
        if (!active || live.current.source !== source) return;
        url = URL.createObjectURL(new Blob([blob], { type }));
        setResult({ source, url, type, loading: false });
      } catch (error) {
        if (active && live.current.source === source && error.code !== 'ERR_CANCELED') setResult(failure());
      }
    })();
    return () => { active = false; controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [source]);
  const loaded = (event, ready) => {
    if (!mounted.current || !preview.url || live.current.source !== source || live.current.preview.url !== preview.url || event.currentTarget.getAttribute('src') !== preview.url) return;
    if (ready) setResult(value => value?.url === preview.url ? {...value, ready:true} : value);
    else setResult(failure());
    if (preview.type === 'application/pdf') live.current.onPdfLoad?.(ready);
  };
  return <div className="space-y-3" data-document-preview data-preview-ready={preview.ready || false}>
    <Notice message={preview.error ? t('Unable to load document preview. Download the file to view it.') : undefined} />
    {preview.loading && <p role="status" className="text-sm text-zinc-400">{t('Loading document preview...')}</p>}
    {preview.url && <>
      {['image/png','image/jpeg','image/webp','image/gif','image/bmp'].includes(preview.type)&&<div className="flex flex-wrap items-center gap-3 text-sm"><label className="flex items-center gap-2">{t('Zoom dokumen')}<input aria-label={t('Zoom dokumen')} type="range" min="50" max="200" step="10" value={zoom} onChange={event=>setZoom(Number(event.target.value))}/><output>{zoom}%</output></label><button type="button" className="underline underline-offset-4" onClick={()=>setRotation(value=>(value+90)%360)}>{t('Putar dokumen')}</button></div>}
      <div className="overflow-hidden rounded-lg border border-zinc-700 bg-white">
        {preview.type === 'application/pdf'
          ? <iframe key={preview.url} src={preview.url} title={`${t('Document preview')}: ${name}`} tabIndex={0} onLoad={event=>loaded(event,true)} onError={strictPdf ? event=>loaded(event,false) : undefined} className="h-[440px] w-full sm:h-[540px]" />
          : ['image/png','image/jpeg','image/webp','image/gif','image/bmp'].includes(preview.type)
            ? <div className="overflow-auto max-h-[65vh] p-3"><img src={preview.url} alt={`${t('Document preview')}: ${name}`} onLoad={event=>loaded(event,true)} style={{transform:`rotate(${rotation}deg) scale(${zoom/100})`,transformOrigin:'center center'}} className="mx-auto max-h-[540px] w-full object-contain" /></div>
            : <p className="p-5 text-sm text-zinc-600">{t('Download the file to view this document.')}</p>}
      </div>
      <a className="inline-block break-all text-sm text-brand-300 underline" href={preview.url} download={name}>{t('Download')}: {name}</a>
    </>}
  </div>;
}
