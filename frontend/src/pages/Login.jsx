import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, AlertCircle } from 'lucide-react';
import { translate } from '../i18n/translations.mjs';
import { retryAfterSeconds } from '../api/retryAfter.mjs';

// Login is Indonesian without changing the saved language used inside the app.
const tr = (key, values) => translate('id', key, values);

function LoginBrand() {
  return (
    <div className="flex items-center gap-4" aria-label="SCMU Sistem Manajemen">
      <img
        src="/scmu-logo.svg?v=20261020"
        alt="Logo PT. SCMU"
        width={80}
        height={95}
        className="flex-shrink-0 object-contain select-none"
      />
      <p className="font-display text-2xl font-bold text-zinc-100 leading-snug">SCMU Sistem Manajemen</p>
    </div>
  );
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [retryAfter, setRetryAfter] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);
  const { login, loading } = useAuth();
  const navigate = useNavigate();
  const busy = loading || submitting;

  useEffect(() => {
    if (retryAfter <= 0) return;
    const timer = setTimeout(() => setRetryAfter(seconds => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [retryAfter]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (pending.current || loading || retryAfter > 0) return;
    pending.current = true;
    setSubmitting(true);
    setError('');
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      setError(err.response?.data?.message || 'Login failed. Please check your credentials.');
      if (err.response?.status === 429) setRetryAfter(retryAfterSeconds(err.response.headers?.['retry-after']));
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div lang="id" className="min-h-screen bg-zinc-950 flex">
      <div className="flex-1 hidden lg:flex items-center justify-center p-12 bg-zinc-900 border-r border-zinc-800">
        <LoginBrand />
      </div>

      <div className="flex-1 flex items-center justify-center px-6 py-10 sm:p-8">
        <div className="w-full max-w-sm">
          <div className="lg:hidden mb-10">
            <LoginBrand />
          </div>

          <h1 className="font-display text-2xl font-bold text-zinc-100 mb-1">Masuk</h1>
          <p className="text-zinc-400 text-sm mb-8">Akses dasbor logistik Anda</p>

          {error && (
            <div role="alert" className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm mb-6">
              <AlertCircle size={16} className="flex-shrink-0" aria-hidden="true" />
              {tr(error)}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-zinc-300 mb-1.5">Alamat email</label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input-field"
                placeholder="nama@perusahaan.com"
                required
                autoFocus
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-zinc-300 mb-1.5">Kata sandi</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-field"
                placeholder="••••••••"
                required
              />
            </div>

            <button
              type="submit"
              disabled={busy || retryAfter > 0}
              aria-label={busy ? 'Sedang masuk' : undefined}
              aria-busy={busy}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-brand-500 text-white font-semibold rounded-lg hover:bg-brand-600 active:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-400 transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed mt-2"
            >
              {busy ? (
                <div aria-hidden="true" className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>{retryAfter > 0 ? tr('Try again in {seconds}s', { seconds: retryAfter }) : 'Masuk'} <ArrowRight size={16} aria-hidden="true" /></>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
