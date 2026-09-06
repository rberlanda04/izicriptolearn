import { useEffect, useRef, useState } from 'react';
import { simulatorApi, simulatorWsUrl } from './api.js';

const MAX_LOGS = 150;
const MAX_HISTORY = 120;

// Estados do socket — "conectando" é importante porque o backend agora é
// assíncrono (getOrCreate restaura do Firestore) e o cliente não pode cair em
// "Simulador offline" enquanto o handshake ainda está rolando.
export const SIM_STATUS = { CONNECTING: 'connecting', OPEN: 'open', CLOSED: 'closed' };

export function useSimulatorSocket() {
  const [status, setStatus] = useState(SIM_STATUS.CONNECTING);
  const [running, setRunning] = useState(false);
  const [config, setConfig] = useState(null);
  const [stats, setStats] = useState(null);
  const [trades, setTrades] = useState([]);
  const [logs, setLogs] = useState([]);
  const [analysisBySymbol, setAnalysisBySymbol] = useState({});
  const [historyBySymbol, setHistoryBySymbol] = useState({});
  const [aiInsights, setAiInsights] = useState([]);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [bootError, setBootError] = useState(null);
  const wsRef = useRef(null);

  useEffect(() => {
    // Guarda contra o StrictMode do React (dev only) rodando mount -> cleanup -> mount:
    // sem isso, o onclose do primeiro socket (fechado pelo próprio cleanup) agenda uma
    // reconexão que cria um SEGUNDO socket vivo, e cada broadcast chega duplicado.
    let cancelled = false;
    let retryTimer;
    let ws;

    // Antes de abrir o WebSocket, acorda o backend (getOrCreate restaura do
    // Firestore). Sem isso, o handshake chega enquanto a sessão ainda está
    // sendo montada no servidor e o cliente vê "offline" por alguns segundos.
    let bootstrapPending = true;
    function bootstrap() {
      simulatorApi.getStatus()
        .then(() => { bootstrapPending = false; if (!cancelled) connect(); })
        .catch((err) => {
          if (cancelled) return;
          setBootError(err?.message || 'Backend indisponível');
          setStatus(SIM_STATUS.CLOSED);
          retryTimer = setTimeout(bootstrap, 5000);
        });
    }

    function connect() {
      if (cancelled) return;
      setStatus(SIM_STATUS.CONNECTING);
      ws = new WebSocket(simulatorWsUrl());
      wsRef.current = ws;

      ws.onopen = () => { if (!cancelled) setStatus(SIM_STATUS.OPEN); };
      ws.onclose = () => {
        if (cancelled) return;
        setStatus(SIM_STATUS.CLOSED);
        // Se o backend caiu entre o bootstrap e o handshake, refaz o bootstrap
        // antes de tentar de novo — o WS sozinho reconecta em loop rápido e nunca
        // acorda o sessionManager.
        retryTimer = setTimeout(bootstrapPending ? bootstrap : connect, 2500);
      };
      ws.onerror = () => ws.close();

      ws.onmessage = (event) => {
        if (cancelled) return;
        const { type, payload } = JSON.parse(event.data);
        switch (type) {
          case 'snapshot':
            setRunning(payload.running);
            setConfig(payload.config);
            setStats(payload.stats);
            setTrades(payload.trades || []);
            setAiEnabled(Boolean(payload.config?.aiAnalyst?.enabled));
            break;
          case 'stats':
            setStats(payload);
            break;
          case 'trade_closed':
            setTrades((prev) => [payload, ...prev].slice(0, 200));
            break;
          case 'analysis':
            setAnalysisBySymbol((prev) => ({ ...prev, [payload.symbol]: payload }));
            setHistoryBySymbol((prev) => {
              const list = prev[payload.symbol] || [];
              const next = [...list, { time: payload.timestamp, price: payload.price, rsi: payload.rsi }].slice(-MAX_HISTORY);
              return { ...prev, [payload.symbol]: next };
            });
            break;
          case 'log':
            setLogs((prev) => [payload, ...prev].slice(0, MAX_LOGS));
            break;
          case 'ai_insight':
            setAiInsights((prev) => [payload, ...prev].slice(0, 30));
            break;
          default:
            break;
        }
      };
    }

    bootstrap();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  return {
    status, bootError,
    connected: status === SIM_STATUS.OPEN,
    running, config, stats, trades, logs, analysisBySymbol, historyBySymbol, aiInsights, aiEnabled,
  };
}
