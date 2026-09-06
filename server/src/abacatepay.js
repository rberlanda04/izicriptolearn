/**
 * AbacatePay — Pix transparente (QR + copia-e-cola dentro do nosso checkout).
 *
 * - Base única p/ sandbox e produção: https://api.abacatepay.com/v2
 *   (chave abc_dev_* = sandbox com endpoint de simulação; abc_prod_* = real).
 * - Valores sempre em CENTAVOS. Envelope de resposta { data, error, success }.
 * - Confirmação de pagamento tem DUAS vias: webhook (produção, ver server.js) e
 *   polling de status pelo frontend. Em ambos os casos, o Pro só é liberado após
 *   `checkPixCharge()` retornar PAID direto da API — um webhook forjado sozinho
 *   nunca libera nada.
 */
const ABACATE_BASE = 'https://api.abacatepay.com/v2';

// Preços Pro em centavos — espelho de PricingPage.jsx (R$ 29/mês, R$ 290/ano).
const PIX_PRICES_CENTS = { monthly: 2900, annual: 29000 };
const PRO_PERIOD_DAYS = { monthly: 30, annual: 365 };

function apiKey() {
  return process.env.ABACATEPAY_API_KEY || '';
}

function isAbacateConfigured() {
  return Boolean(apiKey());
}

function normalizePeriod(period) {
  return period === 'annual' ? 'annual' : 'monthly';
}

function proPeriodDays(period) {
  return PRO_PERIOD_DAYS[normalizePeriod(period)];
}

async function abacateFetch(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${ABACATE_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.success) {
    throw new Error(payload?.error || `AbacatePay ${path} -> ${res.status}`);
  }
  return payload.data;
}

// Cria a cobrança Pix (QR + copia-e-cola). `metadata` volta no check e no
// webhook — usamos para amarrar a cobrança ao usuário (userId) sem confiar no
// que o cliente mandar depois.
function createPixCharge({ amountCents, description, metadata, expiresInSec = 3600 }) {
  if (!isAbacateConfigured()) throw new Error('AbacatePay não configurado (defina ABACATEPAY_API_KEY no .env).');
  return abacateFetch('/transparents/create', {
    method: 'POST',
    body: {
      method: 'PIX',
      data: { amount: amountCents, expiresIn: expiresInSec, ...(metadata ? { metadata } : {}) },
      ...(description ? { description } : {}),
    },
  });
}

function checkPixCharge(chargeId) {
  if (!isAbacateConfigured()) throw new Error('AbacatePay não configurado.');
  return abacateFetch(`/transparents/check?id=${encodeURIComponent(chargeId)}`);
}

// Só funciona em devMode (a API rejeita em produção). Expõe o fluxo completo
// no botão "Simular pagamento" da página de preços em ambiente de teste.
function simulatePixPayment(chargeId) {
  if (!isAbacateConfigured()) throw new Error('AbacatePay não configurado.');
  return abacateFetch(`/transparents/simulate-payment?id=${encodeURIComponent(chargeId)}`, { method: 'POST' });
}

module.exports = {
  PIX_PRICES_CENTS,
  isAbacateConfigured,
  normalizePeriod,
  proPeriodDays,
  createPixCharge,
  checkPixCharge,
  simulatePixPayment,
};
