const { Simulator } = require('./simulator');
const { MarketData } = require('./marketData');
const { AiAnalyst } = require('./aiAnalyst');
const { db, FieldValue } = require('../firestore');

// Sessões inativas por mais de 24h são descartadas — sem isso, cada conta que já visitou
// o simulador uma vez continuaria rodando (e ticando na OKX) pra sempre, sem limite.
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
// Auto-save periódico: mesmo que o processo morra entre eventos, perde-se no máximo
// 1 ciclo de carteira (posições continuam reavaliadas pelo preço ao vivo no restore).
const AUTOSAVE_INTERVAL_MS = 60 * 1000;

/**
 * Cada usuário logado ganha sua própria carteira simulada (saldo, posições, histórico),
 * criada sob demanda no primeiro acesso — sem isso, o botão "Reset" ou uma ordem manual
 * de uma pessoa afetaria o que todo mundo mais está vendo, já que antes só existia UMA
 * instância de TradingEngine compartilhada por todos os visitantes.
 *
 * A carteira é PERSISTIDA em `simulator_states/{userId}` e restaurada ao (re)criar a
 * sessão — restart do servidor, deploy ou limpeza por inatividade não zeram mais a
 * simulação (antes tudo vivia só em memória e qualquer restart apagava tudo).
 *
 * O MarketData (dados de mercado da OKX) e o AiAnalyst continuam compartilhados entre
 * todas as sessões: não fazem sentido duplicados por usuário (mesmo preço pra todo mundo,
 * e o MarketData já tem cache próprio por símbolo/timeframe) e evita multiplicar chamadas
 * à API pública da OKX por N usuários simultâneos.
 */
class SimulatorSessionManager {
    constructor(config) {
        this.config = config;
        this.sharedMarket = new MarketData(config);
        this.sharedAiAnalyst = new AiAnalyst(config, (msg) => console.log('[SIMULADOR]', msg));
        this.sessions = new Map(); // userId -> { simulator: Simulator, lastActiveAt: number }

        const cleanupTimer = setInterval(() => this.cleanupInactive().catch((err) =>
            console.error('[SIMULADOR] falha na limpeza:', err.message)), CLEANUP_INTERVAL_MS);
        cleanupTimer.unref?.();

        const autosaveTimer = setInterval(() => this.saveAllActive().catch((err) =>
            console.error('[SIMULADOR] falha no auto-save:', err.message)), AUTOSAVE_INTERVAL_MS);
        autosaveTimer.unref?.();

        // Melhor esforço no desligamento (deploy/restart): salva tudo antes de sair.
        if (!globalThis.__simShutdownHookInstalled) {
            globalThis.__simShutdownHookInstalled = true;
            for (const sig of ['SIGTERM', 'SIGINT']) {
                process.on(sig, () => {
                    this.saveAllActive()
                        .catch(() => {})
                        .finally(() => process.exit(sig === 'SIGINT' ? 130 : 143));
                });
            }
        }
    }

    stateRef(userId) {
        return db.collection('simulator_states').doc(userId);
    }

    // Cria a sessão do usuário (restaurando a carteira salva, se houver) e marca
    // atividade recente em todas as chamadas seguintes, pra limpeza funcionar.
    // É async de propósito: o restore precisa ler o Firestore antes de entregar.
    async getOrCreate(userId) {
        let session = this.sessions.get(userId);
        if (!session) {
            const simulator = new Simulator({ ...this.config }, { market: this.sharedMarket, aiAnalyst: this.sharedAiAnalyst });
            session = { simulator, lastActiveAt: Date.now() };
            this.sessions.set(userId, session);

            // Restaura a carteira salva (se existir) antes de ligar o loop.
            try {
                const snap = await this.stateRef(userId).get();
                if (snap.exists && snap.data()?.state) {
                    simulator.setState(snap.data().state);
                }
            } catch (err) {
                console.error(`[SIMULADOR] falha ao restaurar carteira (${userId}):`, err.message);
            }

            // Salva a cada evento de trade (abertura/fechamento movem dinheiro).
            for (const evt of ['trade_opened', 'trade_closed']) {
                simulator.on(evt, () => this.saveUserState(userId).catch(() => {}));
            }

            simulator.start().catch((err) => console.error(`[SIMULADOR] Falha ao iniciar sessão (${userId}):`, err.message));
        }
        session.lastActiveAt = Date.now();
        return session.simulator;
    }

    // Persiste a carteira agora (usado pelo auto-save, eventos e rotas de mutação).
    async saveUserState(userId) {
        const session = this.sessions.get(userId);
        if (!session) return false;
        await this.stateRef(userId).set({
            state: session.simulator.getState(),
            updatedAt: FieldValue.serverTimestamp(),
        });
        return true;
    }

    async saveAllActive() {
        await Promise.all([...this.sessions.keys()].map((userId) =>
            this.saveUserState(userId).catch((err) =>
                console.error(`[SIMULADOR] falha ao salvar (${userId}):`, err.message))
        ));
    }

    async cleanupInactive() {
        const cutoff = Date.now() - SESSION_TTL_MS;
        for (const [userId, session] of this.sessions) {
            if (session.lastActiveAt < cutoff) {
                // Salva antes de descartar: se o usuário voltar depois, a carteira
                // é restaurada do banco em vez de recomeçar do zero.
                await this.saveUserState(userId).catch(() => {});
                session.simulator.stop();
                this.sessions.delete(userId);
            }
        }
    }
}

module.exports = { SimulatorSessionManager };
