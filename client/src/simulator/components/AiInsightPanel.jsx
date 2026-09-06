import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Lock, RefreshCw } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent, Badge } from '../../components/ui/card.jsx';
import { Button } from '../../components/ui/button.jsx';
import { cn } from '../../lib/utils.js';
import { simCard, simTitle, simMuted } from '../theme.js';
import { simulatorApi } from '../api.js';

const KIND_LABEL = {
  trade_opened: 'Entrada',
  trade_closed: 'Saída',
  market_read: 'Leitura de mercado',
};

export function AiInsightPanel({ insights, enabled, activeSymbol, locked }) {
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);

  const askNow = async () => {
    if (!activeSymbol) return;
    setLoading(true);
    setDenied(false);
    try {
      await simulatorApi.requestAiInsight(activeSymbol);
    } catch (err) {
      // 403 = plano free (a IA é Pro); qualquer outro erro aparece via log do backend.
      if (err?.status === 403) setDenied(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className={simCard}>
      <CardHeader>
        <CardTitle className={cn('flex items-center gap-2', simTitle)}><Bot size={15} className="text-accent" />Analista IA (NVIDIA)</CardTitle>
        {enabled && !locked && (
          <Button size="sm" variant="outline" className="border-sim-border text-on-dark-strong hover:border-accent" onClick={askNow} disabled={loading || !activeSymbol}>
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            {loading ? 'Consultando...' : `Analisar ${activeSymbol || ''}`}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {!enabled && (
          <p className={cn('text-sm', simMuted)}>
            Analista de IA não configurado neste ambiente no momento.
          </p>
        )}
        {enabled && (locked || denied) && (
          <p className={cn('text-sm', simMuted)}>
            <Lock size={13} className="inline mr-1" />
            Leituras da IA são do plano Pro.{' '}
            <Link to="/precos" className="text-accent font-semibold hover:underline">Ver planos</Link>
          </p>
        )}
        {enabled && !locked && !denied && insights.length === 0 && (
          <p className={cn('text-sm', simMuted)}>Sem comentários ainda — aparecem a cada trade ou ao pedir uma leitura manual.</p>
        )}
        {enabled && !locked && !denied && insights.length > 0 && (
          <div className="max-h-72 overflow-y-auto flex flex-col gap-3">
            {insights.map((i, idx) => (
              <div key={idx} className="rounded-md border border-sim-border bg-ink px-3 py-2.5">
                <div className="flex items-center gap-2 mb-1">
                  <Badge tone="neutral" className="bg-accent/20 text-accent">{i.symbol}</Badge>
                  <span className={cn('text-[10px] uppercase tracking-wide', simMuted)}>{KIND_LABEL[i.kind] || i.kind}</span>
                  <span className={cn('text-[10px] ml-auto', simMuted)}>{new Date(i.timestamp).toLocaleTimeString('pt-BR')}</span>
                </div>
                <p className="text-xs text-on-dark leading-relaxed">{i.text}</p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
