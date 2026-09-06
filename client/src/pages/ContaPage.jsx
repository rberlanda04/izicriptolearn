import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Crown, LogOut, QrCode } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { Card, Badge } from '../components/ui/card.jsx';
import { Button } from '../components/ui/button.jsx';
import { Skeleton } from '../components/ui/Skeleton.jsx';
import { useSeo } from '../lib/useSeo.js';

const PERIOD_LABEL = { monthly: 'Mensal', annual: 'Anual' };
const PIX_STATUS_LABEL = { APPLIED: 'Pago', PAID: 'Pago', PENDING: 'Pendente', EXPIRED: 'Expirado', CANCELLED: 'Cancelado' };

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatCents(cents) {
  if (cents == null) return '—';
  return `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
}

export function ContaPage() {
  const { user, logout, refreshSession } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [journey, setJourney] = useState(null);
  const [history, setHistory] = useState(null);
  const [justPaid, setJustPaid] = useState(false);

  useSeo({ title: 'Minha conta', path: '/conta', noindex: true });

  // Retorno do checkout Stripe legado (?checkout=sucesso): recarrega a sessão
  // para o plano novo aparecer sem precisar sair e entrar de novo.
  useEffect(() => {
    if (searchParams.get('checkout') === 'sucesso') {
      refreshSession().catch(() => {}).finally(() => {
        setJustPaid(true);
        setSearchParams({}, { replace: true });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    api.getJourney().then(setJourney).catch(() => {});
    api.pixHistory().then(setHistory).catch(() => setHistory([]));
  }, []);

  const isPro = user?.plan === 'pro';
  const expiresAt = user?.proExpiresAt || null;

  return (
    <div className="max-w-3xl mx-auto px-6 py-14">
      <h1 className="text-3xl font-bold">Minha conta</h1>

      {justPaid && (
        <div className="mt-5 rounded-2xl bg-good/10 border border-good/30 p-4 flex items-center gap-3">
          <BadgeCheck size={20} className="text-good shrink-0" />
          <div>
            <div className="text-sm font-bold">Pagamento confirmado — bem-vindo ao Pro.</div>
            <div className="text-xs text-muted">Seus cursos avançados já estão desbloqueados.</div>
          </div>
        </div>
      )}

      <Card className="p-6 mt-6 flex flex-wrap items-center gap-4">
        <span className="h-12 w-12 rounded-full bg-accent/10 flex items-center justify-center font-bold text-accent-deep shrink-0">
          {(user?.name || user?.email || '?').slice(0, 1).toUpperCase()}
        </span>
        <div className="flex-1 min-w-[180px]">
          <div className="font-bold">{user?.name || user?.email?.split('@')[0]}</div>
          <div className="text-xs text-muted">{user?.email}</div>
        </div>
        {isPro ? <Badge tone="pro">Pro</Badge> : <Badge>Gratuito</Badge>}
        <button onClick={logout} className="flex items-center gap-1.5 text-xs text-muted hover:text-text-strong">
          <LogOut size={14} /> Sair
        </button>
      </Card>

      <div className="grid sm:grid-cols-2 gap-4 mt-4">
        <Card className="p-6">
          <div className="flex items-center gap-2 text-sm font-bold"><Crown size={16} className="text-accent-deep" /> Plano</div>
          {isPro ? (
            <div className="mt-2 text-sm">
              <span className="font-bold">Pro ativo</span>
              <span className="text-muted"> · {expiresAt ? `válido até ${formatDate(expiresAt)}` : 'sem vencimento (assinatura)'}</span>
              <Link to="/precos" className="mt-4 block"><Button variant="outline" size="sm" className="w-full">Renovar / trocar período</Button></Link>
            </div>
          ) : (
            <div className="mt-2 text-sm text-muted">
              Você está no plano gratuito.
              <Link to="/precos" className="mt-4 block"><Button size="sm" className="w-full">Ver plano Pro <ArrowRight size={14} /></Button></Link>
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="text-sm font-bold">Seu estudo</div>
          {journey ? (
            <div className="mt-2 text-sm text-muted">
              <span className="font-mono-nums font-bold text-text-strong">{journey.totalCompleted}</span>/{journey.totalLessons} aulas ·{' '}
              <span className="font-mono-nums font-bold text-text-strong">{journey.xp}</span> XP · {journey.communityLevel?.label}
            </div>
          ) : (
            <Skeleton className="h-5 w-3/4 mt-2" />
          )}
          <Link to="/painel" className="mt-4 block text-xs font-semibold text-accent-deep hover:underline">Abrir painel</Link>
        </Card>
      </div>

      <h2 className="text-lg font-bold mt-10 mb-3 flex items-center gap-2"><QrCode size={17} /> Pagamentos Pix</h2>
      {history === null ? (
        <div className="space-y-2"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>
      ) : history.length === 0 ? (
        <Card className="p-5 text-sm text-muted">Nenhum pagamento Pix ainda. <Link to="/precos" className="text-accent-deep font-semibold hover:underline">Assinar o Pro</Link></Card>
      ) : (
        <Card className="divide-y divide-border-soft overflow-hidden">
          {history.map((h) => (
            <div key={h.id} className="flex items-center gap-3 px-5 py-3.5 text-sm">
              <span className="font-semibold">Pro {PERIOD_LABEL[h.period] || h.period}</span>
              <span className="text-muted font-[var(--font-mono)] text-xs">{formatCents(h.amountCents)}</span>
              <span className="text-muted text-xs">{formatDate(h.createdAt)}</span>
              <span className={`ml-auto text-xs font-semibold ${h.status === 'APPLIED' || h.status === 'PAID' ? 'text-good' : h.status === 'PENDING' ? 'text-signal' : 'text-muted'}`}>
                {PIX_STATUS_LABEL[h.status] || h.status}
              </span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
