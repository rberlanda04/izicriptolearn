import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown, Lock, Loader2, Radio, Wallet, TrendingUp, TrendingDown, Percent, Trophy, ListChecks, RotateCcw, Bot, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';
import { simulatorApi } from '../simulator/api.js';
import { useAuth } from '../AuthContext.jsx';
import { StatCard } from '../simulator/components/StatCard.jsx';
import { PriceChart } from '../simulator/components/PriceChart.jsx';
import { EquityChart } from '../simulator/components/EquityChart.jsx';
import { SymbolPnlChart } from '../simulator/components/SymbolPnlChart.jsx';
import { PositionsTable } from '../simulator/components/PositionsTable.jsx';
import { TradesTable } from '../simulator/components/TradesTable.jsx';
import { LogPanel } from '../simulator/components/LogPanel.jsx';
import { AiInsightPanel } from '../simulator/components/AiInsightPanel.jsx';
import { ChatView } from '../simulator/components/ChatView.jsx';
import { BacktestPanel } from '../simulator/components/BacktestPanel.jsx';
import { OrderForm } from '../simulator/components/OrderForm.jsx';
import { OrderBookDepth } from '../simulator/components/OrderBookDepth.jsx';
import { useSimulatorSocket, SIM_STATUS } from '../simulator/useSimulatorSocket.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.jsx';
import { cn } from '../lib/utils.js';
import { useSeo } from '../lib/useSeo.js';
import { Button } from '../components/ui/button.jsx';

// Núcleo do simulador (trade, métricas) é grátis; backtest e IA são o
// "simulador completo" do Pro. Em vez de erro seco, a aba vira convite.
function ProLockedPanel({ title, text }) {
  return (
    <div className="rounded-2xl border border-accent/30 bg-accent/10 p-8 text-center max-w-lg mx-auto">
      <span className="inline-flex h-12 w-12 rounded-2xl bg-accent/15 items-center justify-center">
        <Lock size={20} className="text-accent" />
      </span>
      <h3 className="font-bold text-lg mt-4 text-on-dark-strong">{title}</h3>
      <p className="text-sm text-on-dark-muted mt-2">{text}</p>
      <Link to="/precos" className="inline-block mt-5">
        <Button><Crown size={15} /> Ver plano Pro</Button>
      </Link>
    </div>
  );
}

export function SimuladorPage() {
  const { user } = useAuth();
  const isPro = user?.plan === 'pro' || user?.role === 'admin';
  const [tab, setTab] = useState('trade'); // 'trade' (workstation), 'analytics', 'backtest', 'chat'
  const [activeSymbol, setActiveSymbol] = useState(null);
  const [indicatorsLessonHref, setIndicatorsLessonHref] = useState(null);
  const [botAuto, setBotAuto] = useState(true);
  const [busyReset, setBusyReset] = useState(false);

  useSeo({ title: 'Simulador de Trade', path: '/simulador', noindex: true });

  const {
    status, bootError, stats, trades, logs, analysisBySymbol, aiInsights, aiEnabled, config,
  } = useSimulatorSocket();

  useEffect(() => {
    if (stats?.botAutoEnabled !== undefined) {
      setBotAuto(stats.botAutoEnabled);
    }
  }, [stats?.botAutoEnabled]);

  // Resolve o id real da aula de indicadores para links de estudo
  useEffect(() => {
    api.getCourse('trading-e-gestao-de-risco').then((course) => {
      for (const mod of course.modules) {
        const lesson = mod.lessons.find((l) => l.title.startsWith('Indicadores básicos sem misticismo'));
        if (lesson) { setIndicatorsLessonHref(`/cursos/${course.id}/aulas/${lesson.id}`); break; }
      }
    }).catch(() => {});
  }, []);

  const symbols = config?.symbols || ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'];
  const symbol = activeSymbol || symbols[0];
  const currentAnalysis = analysisBySymbol[symbol];
  const currentPrice = currentAnalysis?.price || 0;

  const pnlPositive = (stats?.totalPnl ?? 0) >= 0;
  const unrealizedPositive = (stats?.totalUnrealizedPnl ?? 0) >= 0;

  const handleResetAccount = async () => {
    if (!window.confirm('Deseja resetar a carteira do simulador para $10.000? Todas as posições e histórico serão reiniciados.')) return;
    setBusyReset(true);
    try {
      await simulatorApi.resetAccount(10000);
    } catch (err) {
      alert(`Erro ao resetar conta: ${err.message}`);
    } finally {
      setBusyReset(false);
    }
  };

  const handleToggleBot = async () => {
    try {
      const nextState = !botAuto;
      setBotAuto(nextState);
      await simulatorApi.toggleBotAuto(nextState);
    } catch (err) {
      alert(`Erro ao alterar modo do robô: ${err.message}`);
    }
  };

  // Tela cheia enquanto o backend está montando a sessão (getOrCreate agora é
  // assíncrono: pode estar restaurando do Firestore). Evita números zerados que
  // parecem saldo R$ 10.000 novo e assustam o usuário com "perdeu tudo?".
  if (!stats) {
    return (
      <div className="bg-ink min-h-[calc(100vh-64px)] text-on-dark flex items-center justify-center px-6">
        <div className="text-center max-w-sm">
          {status === SIM_STATUS.CLOSED ? (
            <>
              <Radio size={28} className="text-red-400 mx-auto mb-4" />
              <div className="text-base font-bold text-on-dark-strong">Simulador indisponível no momento</div>
              <p className="text-sm text-on-dark-muted mt-2">
                {bootError || 'Não conseguimos falar com o servidor de simulação. Tentando reconectar…'}
              </p>
            </>
          ) : (
            <>
              <Loader2 size={28} className="text-accent mx-auto mb-4 animate-spin" />
              <div className="text-base font-bold text-on-dark-strong">Carregando sua simulação…</div>
              <p className="text-sm text-on-dark-muted mt-2">
                Restaurando sua carteira do banco de dados. Isso só demora na primeira vez.
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-ink min-h-[calc(100vh-64px)] text-on-dark pb-12">
      {/* Dashboard Header — perfil da conta + ações rápidas */}
      <div className="border-b border-sim-border bg-panel/60 backdrop-blur sticky top-16 z-20">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="h-10 w-10 rounded-full bg-accent/15 text-accent-deep flex items-center justify-center font-bold shrink-0">
              {(user?.name || user?.email || '?').slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-on-dark-strong truncate">
                {(user?.name || user?.email?.split('@')[0] || 'Convidado')}
                <span className="ml-2 text-[10px] font-bold text-accent bg-accent/10 border border-accent/30 rounded-full px-1.5 py-0.5 align-middle">CARTEIRA SIMULADA</span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-on-dark-muted">
                <span className={cn(
                  'flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full',
                  status === SIM_STATUS.OPEN && 'bg-good/15 text-good',
                  status === SIM_STATUS.CONNECTING && 'bg-signal/15 text-signal',
                  status === SIM_STATUS.CLOSED && 'bg-red-500/15 text-red-400'
                )}>
                  <Radio size={9} />
                  {status === SIM_STATUS.OPEN ? 'AO VIVO'
                    : status === SIM_STATUS.CONNECTING ? 'CONECTANDO…'
                    : 'RECONECTANDO'}
                </span>
                <span className="font-[var(--font-mono)]">capital $${(stats?.initialCapital ?? 0).toFixed(0)}</span>
                <span className="font-[var(--font-mono)]">{stats?.openPositions?.length ?? 0} posições abertas</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleToggleBot}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap',
                botAuto
                  ? 'bg-accent/15 text-accent border-accent/40 hover:bg-accent/25'
                  : 'bg-panel-2 text-on-dark-muted border-sim-border hover:text-on-dark'
              )}
              title="Ativar/Pausar entradas autônomas da estratégia quantitativa do robô"
            >
              <Bot size={13} />
              {botAuto ? 'Robô: ON' : 'Robô: OFF'}
            </button>
            <button
              onClick={handleResetAccount}
              disabled={busyReset}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-panel-2 hover:bg-white/10 text-on-dark-muted hover:text-on-dark border border-sim-border transition-colors whitespace-nowrap"
              title="Resetar conta fictícia para $10.000"
            >
              <RotateCcw size={12} className={busyReset ? 'animate-spin' : ''} />
              Reset
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 pt-6">
        {/* Abas Superiores */}
        <Tabs value={tab} onValueChange={setTab}>
          <div className="overflow-x-auto -mx-6 px-6 sm:mx-0 sm:px-0 mb-6">
          <TabsList className="bg-white/10 w-max">
            <TabsTrigger value="trade" className="text-on-dark-muted data-[state=active]:bg-accent data-[state=active]:text-ink font-bold">
              📊 Dashboard
            </TabsTrigger>
            <TabsTrigger value="analytics" className="text-on-dark-muted data-[state=active]:bg-accent data-[state=active]:text-ink">
              📈 Performance
            </TabsTrigger>
            <TabsTrigger value="backtest" className="text-on-dark-muted data-[state=active]:bg-accent data-[state=active]:text-ink">
              🧪 Backtest {!isPro && <Lock size={12} className="inline" />}
            </TabsTrigger>
            <TabsTrigger value="chat" className="text-on-dark-muted data-[state=active]:bg-accent data-[state=active]:text-ink">
              💬 Analista IA {!isPro && <Lock size={12} className="inline" />}
            </TabsTrigger>
          </TabsList>
          </div>

          {/* ABA 1: DASHBOARD DE TRADING */}
          {tab === 'trade' && (
            <div className="space-y-6">
              {/* Linha 1: Métricas-chave do perfil/conta — atualizam em tempo real via WS */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                <StatCard label="Equity" value={`$${(stats?.equity ?? 0).toFixed(2)}`} sub={`Saldo: $${(stats?.balance ?? 0).toFixed(2)}`} icon={Wallet} />
                <StatCard
                  label="P&L Realizado"
                  value={`${pnlPositive ? '+' : ''}$${(stats?.totalPnl ?? 0).toFixed(2)}`}
                  sub={`ROI ${(stats?.roi ?? 0).toFixed(2)}%`}
                  tone={pnlPositive ? 'success' : 'danger'}
                  icon={pnlPositive ? TrendingUp : TrendingDown}
                />
                <StatCard
                  label="P&L Aberto"
                  value={`${unrealizedPositive ? '+' : ''}$${(stats?.totalUnrealizedPnl ?? 0).toFixed(2)}`}
                  sub="Não realizado"
                  tone={unrealizedPositive ? 'success' : 'danger'}
                  icon={Percent}
                />
                <StatCard
                  label="Win rate"
                  value={`${(stats?.winRate ?? 0).toFixed(1)}%`}
                  sub={`${stats?.wins ?? 0}W / ${stats?.losses ?? 0}L`}
                  tone={(stats?.winRate ?? 0) >= 50 ? 'success' : 'danger'}
                  icon={Trophy}
                  progress={stats?.winRate ?? 0}
                />
                <StatCard label="Trades" value={stats?.totalTrades ?? 0} sub={`${stats?.openPositions?.length ?? 0} abertos`} icon={ListChecks} />
                <StatCard
                  label="Max Drawdown"
                  value={`${(stats?.maxDrawdownPercent ?? 0).toFixed(2)}%`}
                  tone="danger"
                  sub={stats?.circuitBreakerTripped ? '⚠ circuit breaker ON' : 'OK'}
                  icon={ShieldCheck}
                />
              </div>

              {/* Linha 2: Gráfico + boleta/livro */}
              <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-6 items-start">
                <PriceChart
                  symbols={symbols}
                  activeSymbol={symbol}
                  onSelect={setActiveSymbol}
                  analysis={analysisBySymbol[symbol]}
                  positions={stats?.openPositions || []}
                  trades={trades}
                  indicatorsLessonHref={indicatorsLessonHref}
                />
                <div className="space-y-5">
                  <OrderForm
                    activeSymbol={symbol}
                    currentPrice={currentPrice}
                    freeMargin={stats?.freeMargin ?? stats?.balance ?? 10000}
                    onOrderSuccess={() => simulatorApi.getStatus()}
                  />
                  <OrderBookDepth symbol={symbol} currentPrice={currentPrice} />
                </div>
              </div>

              {/* Linha 3: Posições + Atividade recente + IA + Logs */}
              <PositionsTable
                positions={stats?.openPositions || []}
                onPositionAction={() => simulatorApi.getStatus()}
              />
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
                <TradesTable trades={trades} />
                <div className="space-y-5">
                  <AiInsightPanel insights={aiInsights} enabled={aiEnabled} activeSymbol={symbol} locked={!isPro} />
                  <LogPanel logs={logs} />
                </div>
              </div>
            </div>
          )}

          {/* ABA 2: PERFORMANCE */}
          {tab === 'analytics' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                <StatCard label="Equity" value={`$${(stats?.equity ?? 0).toFixed(2)}`} sub={`Saldo: $${(stats?.balance ?? 0).toFixed(2)}`} icon={Wallet} />
                <StatCard
                  label="P&L total"
                  value={`${pnlPositive ? '+' : ''}$${(stats?.totalPnl ?? 0).toFixed(2)}`}
                  sub={`ROI ${(stats?.roi ?? 0).toFixed(2)}%`}
                  tone={pnlPositive ? 'success' : 'danger'}
                  icon={pnlPositive ? TrendingUp : TrendingDown}
                />
                <StatCard
                  label="Profit Factor"
                  value={Number.isFinite(stats?.profitFactor) ? stats.profitFactor.toFixed(2) : '∞'}
                  sub="ganho/perda"
                  tone={(stats?.profitFactor ?? 0) >= 1.2 ? 'success' : 'danger'}
                  icon={Percent}
                />
                <StatCard
                  label="Win rate"
                  value={`${(stats?.winRate ?? 0).toFixed(1)}%`}
                  sub={`${stats?.wins ?? 0}W / ${stats?.losses ?? 0}L`}
                  tone={(stats?.winRate ?? 0) >= 50 ? 'success' : 'danger'}
                  icon={Trophy}
                  progress={stats?.winRate ?? 0}
                />
                <StatCard
                  label="Trades"
                  value={stats?.totalTrades ?? 0}
                  sub={`${stats?.openPositions?.length ?? 0} abertos`}
                  icon={ListChecks}
                />
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-[1.6fr_1fr] gap-5 items-start">
                <EquityChart trades={trades} initialCapital={stats?.initialCapital ?? config?.capital ?? 0} />
                <SymbolPnlChart perSymbol={stats?.perSymbol} />
              </div>

              <TradesTable trades={trades} />
            </div>
          )}

          {/* ABA 3: BACKTEST (Pro) */}
          {tab === 'backtest' && (isPro ? <BacktestPanel /> : (
            <ProLockedPanel title="Backtest é Pro" text="Rode a estratégia em dias de mercado real e valide antes de operar — liberado no plano Pro." />
          ))}

          {/* ABA 4: CHAT COM IA (Pro) */}
          {tab === 'chat' && (isPro ? <ChatView enabled={aiEnabled} /> : (
            <ProLockedPanel title="Analista IA é Pro" text="Leitura de mercado e comentários sobre cada trade, explicados em texto — liberado no plano Pro." />
          ))}
        </Tabs>
      </div>
    </div>
  );
}
