// Roundtrip de estado da carteira do simulador (puro, sem Firestore/rede).
// Garante que getState/setState preservam tudo que importa para a simulação
// sobreviver a restart (saldo, posições, acumuladores, cooldowns, flags).
// Roda com: npm test  (node --test, sem dependências novas)
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { TradingEngine } = require('../src/simulator/engine');

const MIN_CONFIG = {
  capital: 10000,
  symbols: ['BTC/USDT'],
  fees: { takerPercent: 0.001, slippagePercent: 0.0003 },
};

function engineWithActivity() {
  const engine = new TradingEngine(MIN_CONFIG);
  engine.balance = 9732.5;
  engine.dayStartBalance = 10000;
  engine.dayKey = '2026-09-05';
  engine.positions = {
    'BTC/USDT': [{
      id: 'pos-abc', symbol: 'BTC/USDT', side: 'BUY', entryPrice: 90000,
      quantity: 0.05, takeProfit: 95000, stopLoss: 88000, entryTime: 123,
    }],
  };
  engine.trades = [{ id: 't1', pnl: 10 }, { id: 't2', pnl: -5 }];
  engine.cooldowns = { 'BTC/USDT': 9999999999999 };
  engine.circuitBreakerTripped = true;
  engine.lastOptimizedAt = 42;
  engine.botAutoEnabled = false;
  engine.lastPriceBySymbol = { 'BTC/USDT': 91000 };
  engine.tradeCount = 2;
  engine.wins = 1;
  engine.losses = 1;
  engine.cumPnl = 5;
  engine.peakBalance = 10100;
  engine.maxDrawdownPercent = 2.5;
  engine.perSymbolStats = { 'BTC/USDT': { trades: 2, pnl: 5, wins: 1 } };
  return engine;
}

describe('simulator state', () => {
  it('roundtrip preserva carteira, posições e acumuladores', () => {
    const state = engineWithActivity().getState();
    const restored = new TradingEngine(MIN_CONFIG);
    restored.setState(state);

    assert.equal(restored.balance, 9732.5);
    assert.equal(restored.dayKey, '2026-09-05');
    assert.deepEqual(Object.keys(restored.positions), ['BTC/USDT']);
    assert.equal(restored.positions['BTC/USDT'][0].entryPrice, 90000);
    assert.equal(restored.trades.length, 2);
    assert.equal(restored.cooldowns['BTC/USDT'], 9999999999999);
    assert.equal(restored.circuitBreakerTripped, true);
    assert.equal(restored.botAutoEnabled, false);
    assert.equal(restored.tradeCount, 2);
    assert.equal(restored.cumPnl, 5);
    assert.equal(restored.maxDrawdownPercent, 2.5);
    assert.deepEqual(restored.perSymbolStats['BTC/USDT'], { trades: 2, pnl: 5, wins: 1 });
    // Stats refletem o estado restaurado:
    assert.equal(restored.getStats().balance, 9732.5);
  });

  it('restaura o capital (reset persiste)', () => {
    const engine = new TradingEngine(MIN_CONFIG);
    engine.config.capital = 5000;
    engine.balance = 5000;
    const restored = new TradingEngine(MIN_CONFIG);
    restored.setState(engine.getState());
    assert.equal(restored.config.capital, 5000);
  });

  it('setState tolera null/lixo sem quebrar', () => {
    const engine = new TradingEngine(MIN_CONFIG);
    assert.doesNotThrow(() => engine.setState(null));
    assert.doesNotThrow(() => engine.setState('lixo'));
    assert.doesNotThrow(() => engine.setState({}));
    assert.equal(engine.balance, 10000);
  });

  it('trades vão capados para caber na doc do Firestore', () => {
    const engine = new TradingEngine(MIN_CONFIG);
    engine.trades = Array.from({ length: 300 }, (_, i) => ({ id: `t${i}` }));
    assert.equal(engine.getState().trades.length, 200);
    assert.equal(engine.getState().trades[0].id, 't100'); // mantém os mais recentes
  });
});
