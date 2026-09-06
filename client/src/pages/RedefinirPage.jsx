import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Loader2, Lock } from 'lucide-react';
import { api } from '../api.js';
import { Button } from '../components/ui/button.jsx';
import { Logo } from '../components/Logo.jsx';
import { useSeo } from '../lib/useSeo.js';

export function RedefinirPage() {
  const { token } = useParams();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  useSeo({ title: 'Nova senha', path: '/redefinir', noindex: true });

  const submit = async (e) => {
    e.preventDefault();
    if (password !== confirm) return setError('As senhas não conferem.');
    if (password.length < 6) return setError('Mínimo de 6 caracteres.');
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-sm mx-auto px-6 py-20">
      <div className="flex items-center gap-2 mb-6"><Logo size={28} /><span className="font-[var(--font-display)] font-bold">iziCripto</span></div>
      <h1 className="text-2xl font-bold">Criar nova senha</h1>
      {done ? (
        <div className="mt-4 rounded-xl bg-good/10 border border-good/30 p-4 text-sm">
          <div className="flex items-center gap-2 font-bold"><CheckCircle2 size={17} className="text-good" /> Senha atualizada.</div>
          <Link to="/entrar" className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-accent-deep hover:underline">
            Entrar agora <ArrowRight size={14} />
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted">
            Nova senha
            <div className="relative">
              <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="Mín. 6 caracteres"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-border-soft bg-card text-sm text-text-strong focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
              />
            </div>
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted">
            Repetir senha
            <div className="relative">
              <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="password" required value={confirm} onChange={(e) => setConfirm(e.target.value)}
                placeholder="Repita a senha"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-border-soft bg-card text-sm text-text-strong focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
              />
            </div>
          </label>
          {error && <p className="text-xs text-red-600 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2.5">{error}</p>}
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : null}
            {busy ? 'Salvando...' : 'Salvar nova senha'}
          </Button>
        </form>
      )}
    </div>
  );
}
