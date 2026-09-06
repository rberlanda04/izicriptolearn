// Lista canônica de timeframes aceitos pela rota de candles do simulador.
// Mesma lista é exposta em /api/simulator/config (campo timeframes) para o
// cliente renderizar o seletor sem ter que adivinhar quais TFs a OKX aceita.
const TIMEFRAMES = [
  { key: '5m',  label: '5m',  seconds: 300,    okx: '5m'  },
  { key: '15m', label: '15m', seconds: 900,    okx: '15m' },
  { key: '1h',  label: '1h',  seconds: 3600,   okx: '1h'  },
  { key: '4h',  label: '4h',  seconds: 14400,  okx: '4h'  },
  { key: '1d',  label: '1d',  seconds: 86400,  okx: '1d'  },
  { key: '1w',  label: '1w',  seconds: 604800, okx: '1w'  },
  { key: '1M',  label: '1m',  seconds: 2592000, okx: '1M' },
];

const TIMEFRAME_KEYS = new Set(TIMEFRAMES.map((t) => t.key));

// Cache por timeframe é maior em gráficos semanais/mensais (300 velas cobrem anos).
function defaultLimitFor(tf) {
  if (tf === '1w' || tf === '1M') return 200;
  if (tf === '1d') return 200;
  return 200;
}

module.exports = { TIMEFRAMES, TIMEFRAME_KEYS, defaultLimitFor };
