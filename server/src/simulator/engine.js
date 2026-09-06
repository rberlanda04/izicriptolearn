const { EventEmitter } = require('events');
const { RSI, MACD, BollingerBands, ATR, EMA } = require('technicalindicators');

/**
 * TradingEngine v2 — lógica única e compartilhada entre simulador ao vivo e backtest.
 *
 * Principais diferenças em relação ao bot v1 (izitradeebot):
 *  - Pontuação de confluência configurável (em vez de "4 de 5" fixo e hardcoded).
 *  - Dimensionamento de posição por risco (% do capital / distância do ATR), não % fixo do capital.
 *  - Trailing stop e SL/TP sempre baseados em ATR (volatilidade real), não percentual fixo.
 *  - Saída por tempo máximo em posição (estava só documentada no v1, nunca implementada).
 *  - Cooldown por símbolo após um trade perdedor, para evitar "revenge trading".
 *  - Circuit breaker de drawdown diário: pausa novas entradas se o prejuízo do dia passar do limite.
 *  - Auto-otimização de parâmetros de fato conectada ao loop principal.
 *  - Emite eventos estruturados (analysis, trade_opened, trade_closed, log, stats, optimizer)
 *    para alimentar tanto o backtest quanto o dashboard em tempo real, sem duplicar lógica.
 */
// Trades continuam sendo guardados para exibição (histórico/dashboard/backtest), mas capados
// nesse tamanho — sem isso, um bot rodando por semanas/meses acumula um array sem limite.
// As estatísticas (getStats) usam acumuladores incrementais à parte, então continuam corretas
// mesmo depois do log de exibição descartar trades antigos.
const TRADES_LOG_CAP = 1000;

function randomPositionId() {
    return `pos-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

class TradingEngine extends EventEmitter {
    constructor(config) {
        super();
        this.config = { ...config };
        this.balance = config.capital;
        this.dayStartBalance = config.capital;
        this.dayKey = null;
        // symbol -> Position[] — mais de uma posição pode ficar aberta no mesmo par ao
        // mesmo tempo (ex: fazer média de preço, ou um hedge long+short manual). O robô
        // automático continua conservador e só abre uma por símbolo (ver tryEnter).
        this.positions = {};
        this.trades = []; // últimos TRADES_LOG_CAP trades, para exibição — não usar para estatísticas agregadas
        this.cooldowns = {}; // symbol -> timestamp until which entries are blocked
        this.circuitBreakerTripped = false;
        this.lastOptimizedAt = 0;
        this.botAutoEnabled = true; // Permite alternar entre bot autônomo e modo manual
        this.lastPriceBySymbol = {}; // Último preço conhecido por par

        // Acumuladores incrementais (O(1) por trade fechado, em vez de re-escanear o
        // histórico inteiro a cada tick — getStats() era chamado em todo ciclo de todo símbolo).
        this.tradeCount = 0;
        this.wins = 0;
        this.losses = 0;
        this.cumPnl = 0;
        this.cumCosts = 0;
        this.cumGrossWins = 0;
        this.cumGrossLosses = 0;
        this.cumDurationMinutes = 0;
        this.peakBalance = config.capital;
        this.maxDrawdownPercent = 0;
        this.perSymbolStats = {}; // symbol -> { trades, pnl, wins }
    }

    log(message) {
        this.emit('log', { message, timestamp: Date.now() });
    }

    // ---------- Helpers de posições (múltiplas por símbolo) ----------

    addPosition(symbol, position) {
        if (!this.positions[symbol]) this.positions[symbol] = [];
        this.positions[symbol].push(position);
    }

    allPositions() {
        return Object.values(this.positions).flat();
    }

    findPosition(symbol, positionId) {
        const list = this.positions[symbol] || [];
        // Sem positionId (chamadas antigas / cliente que só sabe do símbolo), assume a
        // primeira posição da lista — mantém compatibilidade com quem só opera uma por vez.
        return positionId ? list.find((p) => p.id === positionId) : list[0];
    }

    // ---------- Indicadores ----------

    computeTrend(candles, lookback = 10) {
        if (!candles || candles.length < lookback + 5) return 'MIXED';
        const closes = candles.map(c => c.close);
        const ema = EMA.calculate({ period: Math.min(21, Math.floor(candles.length / 2)), values: closes });
        if (ema.length < lookback + 1) return 'MIXED';
        const now = ema[ema.length - 1];
        const before = ema[ema.length - 1 - lookback];
        const changePct = (now - before) / before;
        if (changePct > 0.0008) return 'UP';
        if (changePct < -0.0008) return 'DOWN';
        return 'MIXED';
    }

    analyzeSymbol(symbol, candles, confirmCandlesBySymbolTf) {
        const closes = candles.map(c => c.close);
        const highs = candles.map(c => c.high);
        const lows = candles.map(c => c.low);
        const volumes = candles.map(c => c.volume);
        const price = closes[closes.length - 1];

        const rsiSeries = RSI.calculate({ values: closes, period: this.config.rsiPeriod });
        const rsi = rsiSeries[rsiSeries.length - 1];

        const macdSeries = MACD.calculate({
            values: closes,
            fastPeriod: this.config.macd.fastPeriod,
            slowPeriod: this.config.macd.slowPeriod,
            signalPeriod: this.config.macd.signalPeriod,
            SimpleMAOscillator: false,
            SimpleMASignal: false
        });
        const macd = macdSeries[macdSeries.length - 1] || {};
        const prevMacd = macdSeries[macdSeries.length - 2] || {};

        const bbSeries = BollingerBands.calculate({
            values: closes, period: this.config.bbPeriod, stdDev: this.config.bbStdDev
        });
        const bb = bbSeries[bbSeries.length - 1];

        const atrSeries = ATR.calculate({ high: highs, low: lows, close: closes, period: this.config.atrPeriod });
        const atr = atrSeries[atrSeries.length - 1];

        const emaTrendSeries = EMA.calculate({ period: this.config.trendFilter.emaPeriod, values: closes });
        const ema200 = emaTrendSeries.length ? emaTrendSeries[emaTrendSeries.length - 1] : null;

        const avgVolume = volumes.slice(-this.config.volumePeriod).reduce((s, v) => s + v, 0) / Math.min(this.config.volumePeriod, volumes.length);
        const currentVolume = volumes[volumes.length - 1];
        const volumeMultiplier = avgVolume ? currentVolume / avgVolume : 0;

        const recentCloses = closes.slice(-4);
        const momentum = recentCloses.length === 4
            ? (recentCloses[3] - recentCloses[0]) / recentCloses[0]
            : 0;

        const trends = [];
        if (confirmCandlesBySymbolTf) {
            for (const tfCandles of Object.values(confirmCandlesBySymbolTf)) {
                trends.push(this.computeTrend(tfCandles));
            }
        }
        const upVotes = trends.filter(t => t === 'UP').length;
        const downVotes = trends.filter(t => t === 'DOWN').length;
        let mtfTrend = 'MIXED';
        if (trends.length > 0) {
            if (upVotes > downVotes) mtfTrend = 'UP';
            else if (downVotes > upVotes) mtfTrend = 'DOWN';
        }

        return {
            symbol,
            price,
            rsi,
            macd: { MACD: macd.MACD, signal: macd.signal, histogram: macd.histogram },
            macdRising: (macd.histogram ?? 0) > (prevMacd.histogram ?? 0),
            bb: bb ? {
                upper: bb.upper, middle: bb.middle, lower: bb.lower,
                position: price > bb.upper ? 'ABOVE' : price < bb.lower ? 'BELOW' : 'INSIDE'
            } : null,
            atr,
            ema200,
            aboveEma200: ema200 != null ? price > ema200 : null,
            volume: { current: currentVolume, average: avgVolume, multiplier: volumeMultiplier, confirmed: volumeMultiplier >= this.config.minVolumeMultiplier },
            momentum,
            mtfTrend,
            timestamp: candles[candles.length - 1].timestamp
        };
    }

    // ---------- Decisão de entrada (pontuação de confluência) ----------

    scoreDirection(analysis, direction) {
        const { rsi, macd, bb, volume, momentum, mtfTrend, price } = analysis;
        const reasons = [];
        let score = 0;

        const up = direction === 'BUY';

        if (up ? rsi < this.config.rsiOversold : rsi > this.config.rsiOverbought) {
            score++; reasons.push('RSI extremo');
        }
        if (macd.MACD != null && macd.signal != null) {
            if (up ? macd.MACD > macd.signal : macd.MACD < macd.signal) { score++; reasons.push('MACD alinhado'); }
        }
        if (volume.confirmed) { score++; reasons.push('Volume confirmado'); }
        if (bb) {
            if (up ? price <= bb.lower * 1.002 : price >= bb.upper * 0.998) { score++; reasons.push('Próximo da banda de Bollinger'); }
        }
        if (mtfTrend === (up ? 'UP' : 'DOWN')) { score++; reasons.push('Multi-timeframe confirma'); }
        if (up ? momentum > 0 : momentum < 0) { score++; reasons.push('Momentum de curto prazo alinhado'); }

        return { score, reasons, maxScore: 6 };
    }

    checkEntrySignal(analysis) {
        // Filtro de tendência de longo prazo: só compra a favor do EMA200, só vende contra ele.
        if (this.config.trendFilter.enabled && analysis.aboveEma200 != null) {
            const buy = this.scoreDirection(analysis, 'BUY');
            const sell = this.scoreDirection(analysis, 'SELL');

            const buyAllowed = analysis.aboveEma200;
            const sellAllowed = !analysis.aboveEma200;

            if (buyAllowed && buy.score >= this.config.minConfluenceScore) {
                return { signal: 'BUY', ...buy };
            }
            if (sellAllowed && sell.score >= this.config.minConfluenceScore) {
                return { signal: 'SELL', ...sell };
            }
            return { signal: 'HOLD', score: Math.max(buy.score, sell.score), reasons: [] };
        }

        const buy = this.scoreDirection(analysis, 'BUY');
        if (buy.score >= this.config.minConfluenceScore) return { signal: 'BUY', ...buy };
        const sell = this.scoreDirection(analysis, 'SELL');
        if (sell.score >= this.config.minConfluenceScore) return { signal: 'SELL', ...sell };
        return { signal: 'HOLD', score: Math.max(buy.score, sell.score), reasons: [] };
    }

    // ---------- Dimensionamento de posição por risco ----------

    computeSizing(symbol, price, atr, side) {
        const openExposure = Object.values(this.positions).flat().reduce((sum, p) => sum + p.entryPrice * p.quantity, 0);
        const freeBalance = Math.max(0, this.balance - openExposure);

        const stopDistance = Math.max(atr * this.config.atrMultiplierSL, price * 0.0005);
        const riskAmount = this.balance * this.config.riskPerTrade;
        let quantity = riskAmount / stopDistance;

        const maxCost = Math.min(this.balance * this.config.maxExposurePerSymbol, freeBalance);
        if (quantity * price > maxCost) quantity = maxCost / price;

        const takeProfit = side === 'BUY' ? price + atr * this.config.atrMultiplierTP : price - atr * this.config.atrMultiplierTP;
        const stopLoss = side === 'BUY' ? price - stopDistance : price + stopDistance;

        return { quantity, takeProfit, stopLoss, cost: quantity * price };
    }

    // ---------- Ciclo de vida da posição ----------

    isOnCooldown(symbol, now) {
        return this.cooldowns[symbol] && this.cooldowns[symbol] > now;
    }

    tryEnter(symbol, analysis, now) {
        if (this.circuitBreakerTripped) return null;
        // O robô automático continua conservador: só entra se não houver NENHUMA posição
        // (manual ou automática) já aberta nesse símbolo. Empilhar entradas no mesmo par é
        // uma decisão manual do usuário, não algo que a estratégia automática faz sozinha.
        if ((this.positions[symbol] || []).length > 0) return null;
        if (this.allPositions().length >= this.config.maxPositions) return null;
        if (this.isOnCooldown(symbol, now)) return null;
        if (!analysis.atr || Number.isNaN(analysis.atr)) return null;

        const decision = this.checkEntrySignal(analysis);
        if (decision.signal === 'HOLD') return decision;

        const { quantity, takeProfit, stopLoss, cost } = this.computeSizing(symbol, analysis.price, analysis.atr, decision.signal);
        if (!quantity || quantity <= 0 || cost < 1) return decision;

        const position = {
            id: randomPositionId(),
            symbol,
            side: decision.signal,
            entryPrice: analysis.price,
            quantity,
            takeProfit,
            stopLoss,
            initialStopLoss: stopLoss,
            isManual: false,
            entryTime: now,
            highestPrice: analysis.price,
            lowestPrice: analysis.price,
            score: decision.score,
            reasons: decision.reasons
        };
        this.addPosition(symbol, position);
        this.emit('trade_opened', { ...position });
        this.log(`${decision.signal} em ${symbol} @ ${analysis.price.toFixed(2)} | score ${decision.score}/${decision.maxScore} (${decision.reasons.join(', ')})`);
        return decision;
    }

    updateTrailingStop(position, currentPrice, atr) {
        const trailDistance = atr * this.config.trailingAtrMultiplier;
        if (position.side === 'BUY') {
            if (currentPrice > position.highestPrice) {
                position.highestPrice = currentPrice;
                const candidate = currentPrice - trailDistance;
                if (candidate > position.stopLoss) position.stopLoss = candidate;
            }
        } else {
            if (currentPrice < position.lowestPrice) {
                position.lowestPrice = currentPrice;
                const candidate = currentPrice + trailDistance;
                if (candidate < position.stopLoss) position.stopLoss = candidate;
            }
        }
    }

    checkExit(position, currentPrice, now) {
        if (position.side === 'BUY') {
            if (currentPrice >= position.takeProfit) return 'TAKE_PROFIT';
            if (currentPrice <= position.stopLoss) return 'STOP_LOSS';
        } else {
            if (currentPrice <= position.takeProfit) return 'TAKE_PROFIT';
            if (currentPrice >= position.stopLoss) return 'STOP_LOSS';
        }
        if (this.config.timeBasedExit.enabled) {
            const minutesOpen = (now - position.entryTime) / 60000;
            if (minutesOpen >= this.config.timeBasedExit.maxMinutes) return 'TIME_LIMIT';
        }
        return null;
    }

    // Taxa (taker) + slippage estimado, cobrados na entrada e na saída — sem isso o
    // backtest/paper trading superestima lucro de forma sistemática.
    computeTradingCosts(entryPrice, exitPrice, quantity) {
        const entryNotional = entryPrice * quantity;
        const exitNotional = exitPrice * quantity;
        const rate = this.config.fees.takerPercent + this.config.fees.slippagePercent;
        return (entryNotional + exitNotional) * rate;
    }

    closePosition(symbol, positionId, exitPrice, now, reason) {
        const list = this.positions[symbol];
        const idx = list ? list.findIndex((p) => p.id === positionId) : -1;
        if (idx === -1) return null;
        const position = list[idx];

        const grossPnl = position.side === 'BUY'
            ? (exitPrice - position.entryPrice) * position.quantity
            : (position.entryPrice - exitPrice) * position.quantity;
        const costs = this.computeTradingCosts(position.entryPrice, exitPrice, position.quantity);
        const pnl = grossPnl - costs;
        const pnlPercent = (pnl / (position.entryPrice * position.quantity)) * 100;

        this.balance += pnl;

        const trade = { ...position, exitPrice, exitTime: now, grossPnl, costs, pnl, pnlPercent, reason };
        this.trades.push(trade);
        if (this.trades.length > TRADES_LOG_CAP) this.trades.shift();
        list.splice(idx, 1);
        if (list.length === 0) delete this.positions[symbol];

        // Atualiza os acumuladores (ver constructor) — precisam refletir TODO o histórico,
        // não só o que sobrou em this.trades depois do cap.
        this.tradeCount++;
        this.cumPnl += pnl;
        this.cumCosts += costs;
        this.cumDurationMinutes += (now - position.entryTime) / 60000;
        if (pnl > 0) { this.wins++; this.cumGrossWins += pnl; }
        else if (pnl < 0) { this.losses++; this.cumGrossLosses += Math.abs(pnl); }

        if (this.balance > this.peakBalance) this.peakBalance = this.balance;
        const drawdown = ((this.peakBalance - this.balance) / this.peakBalance) * 100;
        if (drawdown > this.maxDrawdownPercent) this.maxDrawdownPercent = drawdown;

        if (!this.perSymbolStats[symbol]) this.perSymbolStats[symbol] = { trades: 0, pnl: 0, wins: 0 };
        this.perSymbolStats[symbol].trades++;
        this.perSymbolStats[symbol].pnl += pnl;
        if (pnl > 0) this.perSymbolStats[symbol].wins++;

        if (pnl < 0 && this.config.cooldown.enabled) {
            this.cooldowns[symbol] = now + this.config.cooldown.afterLossMinutes * 60000;
        }

        this.emit('trade_closed', trade);
        this.log(`Posição fechada em ${symbol} (${reason}) | P&L ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)} (${pnlPercent.toFixed(2)}%)`);

        this.checkCircuitBreaker(now);
        this.maybeOptimize();

        return trade;
    }

    // ---------- Proteções ----------

    rolloverDayIfNeeded(now) {
        const key = new Date(now).toISOString().slice(0, 10);
        if (this.dayKey !== key) {
            this.dayKey = key;
            this.dayStartBalance = this.balance;
            if (this.circuitBreakerTripped) {
                this.circuitBreakerTripped = false;
                this.log('Novo dia: circuit breaker reiniciado.');
            }
        }
    }

    checkCircuitBreaker(now) {
        if (!this.config.circuitBreaker.enabled || this.circuitBreakerTripped) return;
        const drawdownPct = ((this.dayStartBalance - this.balance) / this.dayStartBalance) * 100;
        if (drawdownPct >= this.config.circuitBreaker.maxDailyDrawdownPercent) {
            this.circuitBreakerTripped = true;
            this.log(`[CIRCUIT BREAKER] Acionado: drawdown diário de ${drawdownPct.toFixed(2)}%. Novas entradas pausadas até o próximo dia.`);
            this.emit('circuit_breaker', { drawdownPct });
        }
    }

    // ---------- Auto-otimização ----------

    maybeOptimize() {
        const cfg = this.config.autoOptimize;
        if (!cfg.enabled) return;
        // Usa tradeCount (contador que nunca reseta), não this.trades.length — esse último
        // é só o tamanho do log de exibição, capado em TRADES_LOG_CAP, e travaria essa
        // cadência para sempre depois do primeiro cap atingido.
        if (this.tradeCount < cfg.minTradesToAdjust) return;
        if (this.tradeCount - this.lastOptimizedAt < cfg.checkEveryTrades) return;

        this.lastOptimizedAt = this.tradeCount;
        const recent = this.trades.slice(-cfg.minTradesToAdjust);
        const wins = recent.filter(t => t.pnl > 0).length;
        const winRate = wins / recent.length;
        const adjustments = [];

        if (winRate < 0.4) {
            this.config.minConfluenceScore = Math.min(6, this.config.minConfluenceScore + 1);
            adjustments.push(`minConfluenceScore -> ${this.config.minConfluenceScore} (mais seletivo)`);
        } else if (winRate > 0.65 && this.config.minConfluenceScore > 3) {
            this.config.minConfluenceScore = Math.max(3, this.config.minConfluenceScore - 1);
            adjustments.push(`minConfluenceScore -> ${this.config.minConfluenceScore} (mais oportunidades)`);
        }

        if (adjustments.length) {
            this.log(`[AUTO-OTIMIZAÇÃO] win rate ${(winRate * 100).toFixed(1)}% | ${adjustments.join(', ')}`);
            this.emit('optimizer', { winRate, adjustments });
        }
    }

    // ---------- Operações Manuais e Gestão Ativa ----------

    getFreeBalance() {
        let openExposure = 0;
        for (const p of this.allPositions()) {
            openExposure += (p.margin || (p.entryPrice * p.quantity));
        }
        return Math.max(0, this.balance - openExposure);
    }

    openManualPosition({ symbol, side, amountUsd, leverage = 1, takeProfit = null, stopLoss = null, isTrailingStop = false, orderType = 'MARKET', limitPrice = null }) {
        if (!symbol) throw new Error('Símbolo obrigatório.');
        if (!['BUY', 'SELL'].includes(side)) throw new Error('Lado inválido (deve ser BUY ou SELL).');

        const lev = Math.max(1, Math.min(20, Number(leverage) || 1));
        const margin = Number(amountUsd);
        if (Number.isNaN(margin) || margin <= 0) throw new Error('Valor da margem inválido.');

        const free = this.getFreeBalance();
        if (margin > free) {
            throw new Error(`Margem solicitada ($${margin.toFixed(2)}) excede o saldo livre ($${free.toFixed(2)}).`);
        }

        const currentPrice = this.lastPriceBySymbol[symbol] || (orderType === 'LIMIT' ? Number(limitPrice) : null);
        if (!currentPrice || currentPrice <= 0) {
            throw new Error(`Preço de mercado para ${symbol} ainda não carregado.`);
        }

        const entryPrice = orderType === 'LIMIT' && limitPrice ? Number(limitPrice) : currentPrice;
        const totalNotional = margin * lev;
        const quantity = totalNotional / entryPrice;

        // Preço de liquidação estimado para posições alavancadas
        let liquidationPrice = null;
        if (lev > 1) {
            const maintenanceMargin = 0.005; // 0.5%
            liquidationPrice = side === 'BUY'
                ? entryPrice * (1 - (1 / lev) + maintenanceMargin)
                : entryPrice * (1 + (1 / lev) - maintenanceMargin);
        }

        // Se TP/SL não foram informados, calcula defaults razoáveis
        const defaultAtr = entryPrice * 0.015; // 1.5%
        let tp = takeProfit ? Number(takeProfit) : (side === 'BUY' ? entryPrice + defaultAtr * 2 : entryPrice - defaultAtr * 2);
        let sl = stopLoss ? Number(stopLoss) : (side === 'BUY' ? entryPrice - defaultAtr : entryPrice + defaultAtr);

        const now = Date.now();
        const position = {
            id: randomPositionId(),
            symbol,
            side,
            entryPrice,
            quantity,
            margin,
            leverage: lev,
            liquidationPrice,
            takeProfit: tp,
            stopLoss: sl,
            initialStopLoss: sl,
            isTrailingStop: Boolean(isTrailingStop),
            isManual: true,
            orderType,
            entryTime: now,
            highestPrice: entryPrice,
            lowestPrice: entryPrice,
            score: 6,
            reasons: ['Ordem manual do usuário']
        };

        this.addPosition(symbol, position);
        this.emit('trade_opened', { ...position });
        this.log(`[MANUAL] Ordem ${side} ${lev}x em ${symbol} aberta @ $${entryPrice.toFixed(2)} (Margem: $${margin.toFixed(2)})`);
        this.emit('stats', this.getStats());
        return position;
    }

    closePositionManual(symbol, positionId, reason = 'MANUAL_CLOSE') {
        const position = this.findPosition(symbol, positionId);
        if (!position) throw new Error(`Nenhuma posição aberta encontrada para ${symbol}.`);

        const currentPrice = this.lastPriceBySymbol[symbol] || position.entryPrice;
        const now = Date.now();
        return this.closePosition(symbol, position.id, currentPrice, now, reason);
    }

    closeAllPositionsManual(reason = 'MANUAL_CLOSE_ALL') {
        const closed = [];
        const now = Date.now();
        for (const [sym, list] of Object.entries(this.positions)) {
            for (const position of [...list]) {
                const currentPrice = this.lastPriceBySymbol[sym] || position.entryPrice;
                const trade = this.closePosition(sym, position.id, currentPrice, now, reason);
                if (trade) closed.push(trade);
            }
        }
        return closed;
    }

    updateStopsManual(symbol, positionId, { takeProfit, stopLoss, isTrailingStop }) {
        const position = this.findPosition(symbol, positionId);
        if (!position) throw new Error(`Posição ${symbol} não encontrada.`);

        if (takeProfit !== undefined && takeProfit !== null && !Number.isNaN(Number(takeProfit))) {
            position.takeProfit = Number(takeProfit);
        }
        if (stopLoss !== undefined && stopLoss !== null && !Number.isNaN(Number(stopLoss))) {
            position.stopLoss = Number(stopLoss);
        }
        if (isTrailingStop !== undefined) {
            position.isTrailingStop = Boolean(isTrailingStop);
        }

        this.log(`[MANUAL] Stops atualizados para ${symbol}: TP $${position.takeProfit.toFixed(2)} | SL $${position.stopLoss.toFixed(2)}`);
        this.emit('stats', this.getStats());
        return position;
    }

    resetAccount(initialCapital = 10000) {
        this.positions = {};
        this.trades = [];
        this.balance = Number(initialCapital) || 10000;
        this.config.capital = this.balance;
        this.dayStartBalance = this.balance;
        this.peakBalance = this.balance;
        this.maxDrawdownPercent = 0;
        this.tradeCount = 0;
        this.wins = 0;
        this.losses = 0;
        this.cumPnl = 0;
        this.cumCosts = 0;
        this.cumGrossWins = 0;
        this.cumGrossLosses = 0;
        this.cumDurationMinutes = 0;
        this.perSymbolStats = {};
        this.circuitBreakerTripped = false;

        this.log(`[CONTA] Carteira do simulador resetada para $${this.balance.toFixed(2)}.`);
        this.emit('stats', this.getStats());
        return { ok: true, balance: this.balance };
    }

    toggleBotAuto(enabled) {
        this.botAutoEnabled = enabled !== undefined ? Boolean(enabled) : !this.botAutoEnabled;
        this.log(`[BOT] Estratégia automática ${this.botAutoEnabled ? 'ATIVADA' : 'PAUSADA'}.`);
        this.emit('stats', this.getStats());
        return { botAutoEnabled: this.botAutoEnabled };
    }

    // ---------- Processamento de um tick de mercado ----------

    processTick(symbol, candles, confirmCandlesBySymbolTf, now = Date.now(), allowEntry = true) {
        this.rolloverDayIfNeeded(now);
        const analysis = this.analyzeSymbol(symbol, candles, confirmCandlesBySymbolTf);
        this.lastPriceBySymbol[symbol] = analysis.price;
        this.emit('analysis', analysis);

        // Itera uma cópia da lista: fechar uma posição durante o loop (liquidação, TP/SL)
        // não pode pular a checagem da próxima posição do mesmo símbolo.
        const list = this.positions[symbol] || [];
        for (const position of [...list]) {
            // Verifica liquidação se alavancado
            if (position.liquidationPrice) {
                const isLiquidated = position.side === 'BUY'
                    ? analysis.price <= position.liquidationPrice
                    : analysis.price >= position.liquidationPrice;
                if (isLiquidated) {
                    this.closePosition(symbol, position.id, position.liquidationPrice, now, 'LIQUIDATION');
                    continue;
                }
            }

            if (position.isTrailingStop || !position.isManual) {
                this.updateTrailingStop(position, analysis.price, analysis.atr);
            }
            const exitReason = this.checkExit(position, analysis.price, now);
            if (exitReason) this.closePosition(symbol, position.id, analysis.price, now, exitReason);
        }

        if ((this.positions[symbol] || []).length === 0 && allowEntry && this.botAutoEnabled) {
            this.tryEnter(symbol, analysis, now);
        }

        this.emit('stats', this.getStats());
        return analysis;
    }

    getStats() {
        const total = this.tradeCount;
        const roi = ((this.balance - this.config.capital) / this.config.capital) * 100;
        const profitFactor = this.cumGrossLosses > 0
            ? this.cumGrossWins / this.cumGrossLosses
            : (this.cumGrossWins > 0 ? Infinity : 0);
        const avgTradeMinutes = total > 0 ? this.cumDurationMinutes / total : 0;

        const perSymbol = {};
        for (const symbol of this.config.symbols) {
            const s = this.perSymbolStats[symbol];
            if (!s || s.trades === 0) continue;
            perSymbol[symbol] = { trades: s.trades, pnl: s.pnl, winRate: (s.wins / s.trades) * 100 };
        }

        // Posições com cálculo de P&L não realizado e preço atual
        const openPositions = this.allPositions().map(p => {
            const currentPrice = this.lastPriceBySymbol[p.symbol] || p.entryPrice;
            const gross = p.side === 'BUY'
                ? (currentPrice - p.entryPrice) * p.quantity
                : (p.entryPrice - currentPrice) * p.quantity;
            const margin = p.margin || (p.entryPrice * p.quantity);
            const roePercent = margin > 0 ? (gross / margin) * 100 : 0;
            return {
                ...p,
                currentPrice,
                unrealizedPnl: gross,
                unrealizedPnlPercent: roePercent
            };
        });

        const totalUnrealizedPnl = openPositions.reduce((s, p) => s + (p.unrealizedPnl || 0), 0);
        const usedMargin = openPositions.reduce((s, p) => s + (p.margin || (p.entryPrice * p.quantity)), 0);
        const freeMargin = Math.max(0, this.balance - usedMargin);
        const equity = this.balance + totalUnrealizedPnl;

        return {
            balance: this.balance,
            equity,
            freeMargin,
            usedMargin,
            totalUnrealizedPnl,
            initialCapital: this.config.capital,
            totalPnl: this.cumPnl,
            totalCosts: this.cumCosts,
            roi,
            totalTrades: total,
            wins: this.wins,
            losses: this.losses,
            winRate: total > 0 ? (this.wins / total) * 100 : 0,
            profitFactor,
            maxDrawdownPercent: this.maxDrawdownPercent,
            avgTradeMinutes,
            openPositions,
            botAutoEnabled: this.botAutoEnabled,
            circuitBreakerTripped: this.circuitBreakerTripped,
            perSymbol
        };
    }

    // ---------- Persistência ( Carteira sobrevive a restart / limpeza ) ----------
    // Trades de exibição vão capados (a doc do Firestore tem limite de 1MB) — as
    // estatísticas usam os acumuladores, que vão completos e continuam exatas.

    getState() {
        return {
            capital: this.config.capital,
            balance: this.balance,
            dayStartBalance: this.dayStartBalance,
            dayKey: this.dayKey,
            positions: this.positions,
            trades: (this.trades || []).slice(-200),
            cooldowns: this.cooldowns,
            circuitBreakerTripped: this.circuitBreakerTripped,
            lastOptimizedAt: this.lastOptimizedAt,
            botAutoEnabled: this.botAutoEnabled,
            lastPriceBySymbol: this.lastPriceBySymbol,
            tradeCount: this.tradeCount,
            wins: this.wins,
            losses: this.losses,
            cumPnl: this.cumPnl,
            cumCosts: this.cumCosts,
            cumGrossWins: this.cumGrossWins,
            cumGrossLosses: this.cumGrossLosses,
            cumDurationMinutes: this.cumDurationMinutes,
            peakBalance: this.peakBalance,
            maxDrawdownPercent: this.maxDrawdownPercent,
            perSymbolStats: this.perSymbolStats,
        };
    }

    setState(state) {
        if (!state || typeof state !== 'object') return;
        if (Number.isFinite(state.capital)) this.config.capital = state.capital;
        if (Number.isFinite(state.balance)) this.balance = state.balance;
        if (Number.isFinite(state.dayStartBalance)) this.dayStartBalance = state.dayStartBalance;
        if (state.dayKey !== undefined) this.dayKey = state.dayKey;
        if (state.positions && typeof state.positions === 'object') this.positions = state.positions;
        if (Array.isArray(state.trades)) this.trades = state.trades;
        if (state.cooldowns && typeof state.cooldowns === 'object') this.cooldowns = state.cooldowns;
        if (typeof state.circuitBreakerTripped === 'boolean') this.circuitBreakerTripped = state.circuitBreakerTripped;
        if (Number.isFinite(state.lastOptimizedAt)) this.lastOptimizedAt = state.lastOptimizedAt;
        if (typeof state.botAutoEnabled === 'boolean') this.botAutoEnabled = state.botAutoEnabled;
        if (state.lastPriceBySymbol && typeof state.lastPriceBySymbol === 'object') this.lastPriceBySymbol = state.lastPriceBySymbol;
        for (const k of ['tradeCount', 'wins', 'losses', 'cumPnl', 'cumCosts', 'cumGrossWins', 'cumGrossLosses', 'cumDurationMinutes', 'peakBalance', 'maxDrawdownPercent']) {
            if (Number.isFinite(state[k])) this[k] = state[k];
        }
        if (state.perSymbolStats && typeof state.perSymbolStats === 'object') this.perSymbolStats = state.perSymbolStats;
        this.emit('stats', this.getStats());
    }
}

module.exports = { TradingEngine };
