import { useEffect, useId, useRef, useState } from 'react';
import { Globe2 } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { LANGUAGES } from '../../i18n/translations.mjs';

export default function LanguageSwitcher({ compact = false }) {
  const { language, setLanguage } = useLanguage();
  const id = useId();
  const root = useRef(null), trigger = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  if (compact) return (
    <div className="relative shrink-0" ref={root} data-language-picker>
      <button ref={trigger} type="button" data-language-toggle={true} aria-label="Bahasa / Language" title="Bahasa / Language" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(value => !value)} className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400">
        <Globe2 size={18} aria-hidden="true" />
      </button>
      {open && <div id={id} role="group" aria-label="Bahasa / Language" className="language-popup absolute top-full right-0 mt-2 z-50 w-40 rounded-lg border border-zinc-700 bg-zinc-900 p-1 shadow-xl">
        {Object.entries(LANGUAGES).map(([code, name]) => <button key={code} type="button" lang={code} data-language-option={code} aria-pressed={language === code}
          onClick={() => { setLanguage(code); setOpen(false); trigger.current?.focus(); }}
          className={`block w-full rounded-md px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400 ${language === code ? 'bg-brand-500/15 text-brand-400' : 'text-zinc-200 hover:bg-zinc-800'}`}>{name}</button>)}
      </div>}
    </div>
  );
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="flex items-center gap-2 text-xs font-medium text-zinc-400">
        <Globe2 size={14} aria-hidden="true" /> Bahasa / Language
      </label>
      <select id={id} value={language} onChange={event => setLanguage(event.target.value)} className="input-field w-full text-sm" lang={language}>
        {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
      </select>
    </div>
  );
}
