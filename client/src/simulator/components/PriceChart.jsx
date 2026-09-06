import { Link } from 'react-router-dom';
import { useState } from 'react';
import { LineChart as LineChartIcon, TrendingUp, TrendingDown, ArrowUpRight } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent, Badge } from '../../components/ui/card.jsx';
import { CandlestickChart, TIMEFRAMES, TF_STORAGE_KEY } from './CandlestickChart.jsx';
import { TokenIcon } from './TokenIcon.jsx';
import { cn } from '../../lib/utils.js';
import { simCard, simTitle } from '../theme.js';

export function PriceChart({ symbols, activeSymbol, onSelect, analysis, positions, trades, indicatorsLessonHref }) {
  const a = analysis;
  // Persistência local do timeframe escolhido (sobrevive a reload). O backend
  // não precisa saber o que o cliente está vendo — só o serve.
  const [timeframe, setTimeframe] = useState(() => {
    if (typeof window === 'undefined') return '15m';
    const saved = localStorage.getItem(TF_STORAGE_KEY);
    return TIMEFRAMES.some((t) => t.key === saved) ? saved : '15m';
  });
  const setTf = (tf) => { setTimeframe(tf); try { localStorage.setItem(TF_STORAGE_KEY, tf); } catch {} };

  return (
    <Card className={simCard}>
      <CardHeader className="flex-wrap">
        <CardTitle className={cn('flex items-center gap-2', simTitle)}><LineChartIcon size={15} className="text-accent" />Gráfico de velas ao vivo</CardTitle>
        <div className="flex gap-1 overflow-x-auto max-w-full">
          {symbols.map((s) => (
            <button
              key={s}
              onClick={() => onSelect(s)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors shrink-0',
                activeSymbol === s ? 'bg-accent text-ink' : 'bg-white/10 text-on-dark-muted hover:text-on-dark-strong'
              )}
            >
              <TokenIcon symbol={s} className="text-base leading-none" />
              {s}
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent>
        <div className="flex items-center gap-1 overflow-x-auto mb-3 -mx-1 px-1" role="tablist" aria-label="Timeframe do gráfico">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.key}
              role="tab"
              aria-selected={timeframe === tf.key}
              onClick={() => setTf(tf.key)}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-semibold font-[var(--font-mono)] transition-colors shrink-0',
                timeframe === tf.key ? 'bg-accent text-ink' : 'bg-white/5 text-on-dark-muted hover:text-on-dark-strong'
              )}
            >
              {tf.label}
            </button>
          ))}
        </div>

        <div className="h-[260px]">
          <CandlestickChart symbol={activeSymbol} positions={positions} trades={trades} timeframe={timeframe} />
        </div>

        {a && (
          <div className="flex flex-wrap gap-2 mt-4">
            <Badge tone="dark">RSI {a.rsi?.toFixed(1) ?? '—'}</Badge>
            <Badge tone={a.macd?.MACD > a.macd?.signal ? 'success' : 'danger'} className="inline-flex items-center gap-1">
              {a.macd?.MACD > a.macd?.signal ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
              MACD
            </Badge>
            <Badge tone="dark">BB {a.bb?.position ?? '—'}</Badge>
            <Badge tone={a.volume?.confirmed ? 'success' : 'dark'}>Vol {a.volume?.multiplier?.toFixed(2) ?? '—'}x</Badge>
            <Badge tone={a.aboveEma200 ? 'success' : 'danger'} className="inline-flex items-center gap-1">
              {a.aboveEma200 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
              EMA200
            </Badge>
            <Badge tone="dark">MTF {a.mtfTrend ?? '—'}</Badge>
            {indicatorsLessonHref && (
              <Link
                to={indicatorsLessonHref}
                className="text-[11px] font-semibold text-accent hover:text-accent/80 inline-flex items-center gap-0.5 ml-1"
              >
                O que significam esses sinais? <ArrowUpRight size={11} />
              </Link>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
