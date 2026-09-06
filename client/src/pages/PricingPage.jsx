import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Check, Copy, Lock, QrCode, RefreshCw, ShieldCheck, Zap } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { Card } from '../components/ui/card.jsx';
import { Button } from '../components/ui/button.jsx';
import { cn } from '../lib/utils.js';
import { useSeo } from '../lib/useSeo.js';

const FREE_FEATURES = ['Cursos de fundamentos, segurança e riscos', 'Glossário completo', 'Progresso salvo na sua conta — pra sempre'];
const PRO_FEATURES = ['Tudo do plano gratuito', 'Cursos avançados (DeFi, Stablecoins e Trading)', 'Simulador de trade completo, com IA', 'Novos cursos avançados assim que lançados'];

const ANNUAL_PRICE = 290;
const MONTHLY_PRICE = 29;

const FAQS = [
  {
    q: 'Como funciona o pagamento via Pix?',
    a: 'Você gera um QR Code aqui mesmo, paga no app do seu banco e a liberação do Pro é automática em segundos — sem cartão, sem cadastro em outro site. O QR vale 30 minutos.',
  },
  {
    q: 'O Pro renova sozinho?',
    a: 'Não. O Pix é pagamento único: o mensal libera 30 dias e o anual, 365 dias. Quando vencer, você decide se gera um novo Pix — sem cobrança surpresa.',
  },
  {
    q: 'E se eu pagar e não liberar?',
    a: 'A confirmação chega em segundos via notificação do banco. Se algo travar, o status é reconferido automaticamente — e você pode gerar um novo QR sem pagar duas vezes pelo mesmo período.',
  },
];

export function PricingPage() {
  const { user, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [configured, setConfigured] = useState(false);
  const [annualConfigured, setAnnualConfigured] = useState(false);
  const [pixEnabled, setPixEnabled] = useState(false);
  const [period, setPeriod] = useState('monthly');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Pix transparente (QR no site)
  const [pixCharge, setPixCharge] = useState(null);
  const [pixBusy, setPixBusy] = useState(false);
  const [pixError, setPixError] = useState(null);
  const [pixCopied, setPixCopied] = useState(false);
  const [pixDone, setPixDone] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useSeo({
    title: 'Planos',
    description: 'Comece grátis, pra sempre. Avance para o Pro por R$29/mês e desbloqueie os cursos avançados e o simulador de trade completo.',
    path: '/precos',
  });

  useEffect(() => {
    api.billingStatus().then((s) => {
      setConfigured(s.configured);
      setAnnualConfigured(s.annualConfigured);
      setPixEnabled(Boolean(s.abacate?.configured));
    }).catch(() => {});
  }, []);

  // O seletor de período aparece se QUALQUER método suportar anual —
  // antes ele dependia só do Stripe e o Pix anual ficava inalcançável.
  const showPeriodToggle = annualConfigured || pixEnabled;
  const stripeAnnualOk = period !== 'annual' || annualConfigured;
  const isPro = user?.plan === 'pro';

  const subscribe = async () => {
    if (!user) return navigate('/entrar');
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.checkout(period);
      window.location.href = url;
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // ---------- Pix ----------
  const pixAmountLabel = period === 'annual' ? `R$ ${ANNUAL_PRICE}` : `R$ ${MONTHLY_PRICE}`;
  const pixExpiresMs = pixCharge?.expiresAt ? new Date(pixCharge.expiresAt).getTime() - now : 0;
  const pixExpired = pixCharge && pixExpiresMs <= 0 && !pixDone;

  const createPix = async () => {
    if (!user) return navigate('/entrar');
    setPixBusy(true);
    setPixError(null);
    setPixDone(false);
    setPixCopied(false);
    try {
      const charge = await api.pixCreate(period);
      setPixCharge(charge);
    } catch (err) {
      setPixError(err.message);
    } finally {
      setPixBusy(false);
    }
  };

  const copyPixCode = async () => {
    if (!pixCharge?.brCode) return;
    try {
      await navigator.clipboard.writeText(pixCharge.brCode);
      setPixCopied(true);
    } catch {
      setPixError('Não consegui copiar — selecione o código manualmente.');
    }
  };

  // Relógio do countdown do QR (1s) + polling de status (4s). Para quando paga,
  // vence ou desmonta. O backend também recebe webhook — o polling é só o
  // caminho de confirmação visível no site.
  useEffect(() => {
    if (!pixCharge || pixDone || pixExpired) return;
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(async () => {
      try {
        const st = await api.pixStatus(pixCharge.id);
        if (st.status === 'PAID') {
          clearInterval(poll);
          clearInterval(clock);
          setPixDone(true);
          await refreshSession();
          navigate('/painel', { state: { pro: 'novo' } });
        }
      } catch {
        // Falha passageira de rede não derruba o polling; o próximo ciclo tenta.
      }
    }, 4000);
    return () => { clearInterval(poll); clearInterval(clock); };
  }, [pixCharge, pixDone, pixExpired, navigate, refreshSession]);

  const simulatePix = async () => {
    if (!pixCharge) return;
    setPixBusy(true);
    setPixError(null);
    try {
      const st = await api.pixSimulate(pixCharge.id);
      if (st.status === 'PAID') {
        setPixDone(true);
        await refreshSession();
        navigate('/painel', { state: { pro: 'novo' } });
      }
    } catch (err) {
      setPixError(err.message);
    } finally {
      setPixBusy(false);
    }
  };

  return (
    <div>
      {/* Cabeçalho */}
      <section className="max-w-5xl mx-auto px-6 pt-16 pb-4 text-center">
        <span className="font-[var(--font-mono)] text-xs uppercase tracking-widest text-accent-deep">Planos</span>
        <h1 className="text-3xl md:text-4xl font-bold mt-2 text-balance">Um preço honesto, sem letra miúda</h1>
        <p className="text-muted mt-3 max-w-xl mx-auto">Comece grátis, pra sempre. Avance para o Pro quando quiser os cursos avançados e o simulador completo — pague com Pix e libere na hora.</p>

        {showPeriodToggle && (
          <div className="flex justify-center mt-8">
            <div className="inline-flex items-center gap-1 bg-card border border-border-soft rounded-full p-1" role="tablist" aria-label="Período do plano">
              {[
                { key: 'monthly', label: `Mensal · R$ ${MONTHLY_PRICE}` },
                { key: 'annual', label: `Anual · R$ ${ANNUAL_PRICE}`, badge: '−17%' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  role="tab"
                  aria-selected={period === opt.key}
                  onClick={() => { setPeriod(opt.key); setPixCharge(null); setPixDone(false); }}
                  className={cn(
                    'flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-semibold transition-colors',
                    period === opt.key ? 'bg-accent text-ink' : 'text-muted hover:text-text-strong'
                  )}
                >
                  {opt.label}
                  {opt.badge && (
                    <span className={cn(
                      'text-[10px] font-bold px-1.5 py-0.5 rounded-full',
                      period === opt.key ? 'bg-ink/20 text-ink' : 'bg-good/15 text-good'
                    )}>
                      {opt.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Cartões */}
      <section className="max-w-4xl mx-auto px-6 py-10 grid md:grid-cols-2 gap-6 items-stretch">
        <Card className="p-8 flex flex-col">
          <span className="text-xs font-semibold text-muted uppercase tracking-wide">Gratuito</span>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-4xl font-bold">R$ 0</span>
            <span className="text-sm text-muted">pra sempre</span>
          </div>
          <ul className="mt-6 space-y-3 flex-1">
            {FREE_FEATURES.map((f) => (
              <li key={f} className="flex items-start gap-2.5 text-sm"><Check size={16} className="text-good shrink-0 mt-0.5" /> {f}</li>
            ))}
          </ul>
          <Link to={user ? '/painel' : '/registrar'} className="mt-8">
            <Button variant="outline" className="w-full">{user ? 'Ir para o painel' : 'Criar conta grátis'}</Button>
          </Link>
        </Card>

        <Card className="p-8 bg-ink text-on-dark border-none relative flex flex-col overflow-hidden">
          <div className="absolute -top-24 -right-24 w-64 h-64 bg-accent/20 rounded-full blur-3xl" aria-hidden="true" />
          <span className="absolute top-5 right-5 bg-accent text-ink text-[11px] font-bold px-3 py-1 rounded-full">Recomendado</span>
          <span className="text-xs font-semibold text-accent uppercase tracking-wide">Pro</span>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-4xl font-bold text-on-dark-strong">{period === 'annual' ? `R$ ${ANNUAL_PRICE}` : `R$ ${MONTHLY_PRICE}`}</span>
            <span className="text-sm text-on-dark-muted">{period === 'annual' ? '/ano · equivale a R$ 24,17/mês' : '/mês'}</span>
          </div>
          <ul className="mt-6 space-y-3 flex-1">
            {PRO_FEATURES.map((f) => (
              <li key={f} className="flex items-start gap-2.5 text-sm text-on-dark"><Check size={16} className="text-accent shrink-0 mt-0.5" /> {f}</li>
            ))}
          </ul>

          {isPro ? (
            <div className="mt-8 rounded-xl bg-good/15 border border-good/30 p-4 flex items-center gap-3">
              <BadgeCheck size={20} className="text-good shrink-0" />
              <div className="flex-1">
                <div className="text-sm font-bold text-on-dark-strong">Você já é Pro</div>
                <div className="text-xs text-on-dark-muted">Acesso total liberado. Bons estudos.</div>
              </div>
              <Link to="/painel"><Button size="sm">Painel <ArrowRight size={14} /></Button></Link>
            </div>
          ) : (
            <div className="mt-8">
              {configured && stripeAnnualOk && (
                <>
                  <Button className="w-full" size="lg" onClick={subscribe} disabled={busy}>
                    {busy ? 'Redirecionando…' : `Assinar Pro no cartão — ${period === 'annual' ? `R$ ${ANNUAL_PRICE}/ano` : `R$ ${MONTHLY_PRICE}/mês`}`}
                  </Button>
                  {error && <p className="text-xs text-red-400 mt-2">{error}</p>}
                </>
              )}
              {configured && !stripeAnnualOk && (
                <p className="text-xs text-on-dark-muted flex items-start gap-1.5">
                  <Lock size={12} className="mt-0.5 shrink-0" /> Plano anual no cartão em breve — o Pix abaixo já funciona.
                </p>
              )}

              {pixEnabled && (
                <div className={cn(configured && stripeAnnualOk && 'mt-6 pt-6 border-t border-white/10')}>
                  {!pixCharge ? (
                    <Button
                      variant={configured ? 'outline' : 'primary'}
                      size="lg"
                      className={cn('w-full', configured && 'border-white/20 text-on-dark-strong hover:border-accent')}
                      onClick={createPix}
                      disabled={pixBusy}
                    >
                      <QrCode size={17} /> {pixBusy ? 'Gerando QR…' : `Pagar ${pixAmountLabel} com Pix`}
                    </Button>
                  ) : pixDone ? (
                    <p className="text-sm font-semibold text-good flex items-center gap-2"><BadgeCheck size={17} /> Pagamento confirmado — liberando seu Pro…</p>
                  ) : pixExpired ? (
                    <div>
                      <p className="text-xs text-red-400">QR vencido (vale 30 min).</p>
                      <Button variant="outline" className="w-full mt-2 border-white/20 text-on-dark-strong" onClick={createPix} disabled={pixBusy}>
                        Gerar novo QR
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center rounded-2xl bg-white/[0.04] border border-white/10 p-5">
                      <img src={pixCharge.brCodeBase64} alt="QR Code Pix para assinar o Pro" className="w-48 h-48 rounded-xl bg-white p-2" />
                      <div className="text-xs text-on-dark-muted mt-3 font-[var(--font-mono)] tabular-nums">
                        expira em {String(Math.floor(pixExpiresMs / 60000)).padStart(2, '0')}:{String(Math.floor((pixExpiresMs % 60000) / 1000)).padStart(2, '0')}
                      </div>
                      <div className="flex items-center gap-2 mt-3 w-full">
                        <button onClick={copyPixCode} className="flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold text-ink bg-accent hover:bg-accent/90 rounded-full px-3.5 py-2.5 transition-colors">
                          <Copy size={13} /> {pixCopied ? 'Código copiado!' : 'Copiar código Pix'}
                        </button>
                      </div>
                      <p className="text-[11px] text-on-dark-muted mt-2.5 text-center">1. Pague no app do banco · 2. A liberação é automática aqui</p>
                      {pixCharge.devMode && (
                        <Button variant="ghost" size="sm" className="mt-1 text-on-dark-muted" onClick={simulatePix} disabled={pixBusy}>
                          {pixBusy ? 'Simulando…' : 'Simular pagamento (ambiente de teste)'}
                        </Button>
                      )}
                    </div>
                  )}
                  {pixError && <p className="text-xs text-red-400 mt-2">{pixError}</p>}
                </div>
              )}

              {!configured && !pixEnabled && (
                <p className="text-[11px] text-on-dark-muted mt-2 flex items-start gap-1.5">
                  <Lock size={12} className="mt-0.5 shrink-0" />
                  Cobrança ainda não ativa neste ambiente (demonstração) — nenhum valor será cobrado.
                </p>
              )}
            </div>
          )}
        </Card>
      </section>

      {/* Garantias */}
      <section className="max-w-4xl mx-auto px-6 pb-4 grid sm:grid-cols-3 gap-4">
        {[
          { icon: Zap, title: 'Liberação em segundos', text: 'Pagou no Pix, o Pro destrava sozinho. Sem espera, sem comprovante por e-mail.' },
          { icon: ShieldCheck, title: 'Sem renovação surpresa', text: 'Pix é pagamento único por período. Venceu, você decide se renova.' },
          { icon: RefreshCw, title: 'Troque de período quando quiser', text: 'Mensal para testar, anual para economizar 17%. O próximo Pix já vale no novo ciclo.' },
        ].map(({ icon: Icon, title, text }) => (
          <div key={title} className="flex gap-3 items-start">
            <span className="h-9 w-9 rounded-xl bg-accent/10 flex items-center justify-center shrink-0"><Icon size={17} className="text-accent-deep" /></span>
            <div>
              <div className="text-sm font-bold">{title}</div>
              <div className="text-xs text-muted mt-1 leading-relaxed">{text}</div>
            </div>
          </div>
        ))}
      </section>

      {/* FAQ */}
      <section className="max-w-2xl mx-auto px-6 py-12">
        <h2 className="text-lg font-bold text-center mb-6">Perguntas frequentes</h2>
        <div className="space-y-3">
          {FAQS.map((f) => (
            <details key={f.q} className="group rounded-2xl border border-border-soft bg-card px-5 py-4 open:shadow-sm transition-shadow">
              <summary className="text-sm font-semibold cursor-pointer list-none flex items-center justify-between gap-3">
                {f.q}
                <span className="text-muted group-open:rotate-45 transition-transform text-lg leading-none shrink-0">+</span>
              </summary>
              <p className="text-sm text-muted mt-2 leading-relaxed">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
