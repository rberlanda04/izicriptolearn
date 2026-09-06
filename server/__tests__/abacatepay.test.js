// Testes do módulo AbacatePay — lógica pura + envelope HTTP com fetch mockado.
// Sem rede, sem chave (apaga a var antes de importar).
// Roda com: npm test  (node --test, sem dependências novas)
delete process.env.ABACATEPAY_API_KEY;

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  PIX_PRICES_CENTS,
  isAbacateConfigured,
  normalizePeriod,
  proPeriodDays,
  createPixCharge,
  checkPixCharge,
} = require('../src/abacatepay');

const realFetch = global.fetch;

function mockFetchOnce(payload, ok = true, status = 200) {
  const seen = {};
  global.fetch = async (url, options) => {
    seen.url = url;
    seen.options = options;
    return { ok, status, json: async () => payload };
  };
  return seen;
}

describe('abacatepay', () => {
  beforeEach(() => { delete process.env.ABACATEPAY_API_KEY; });
  afterEach(() => { global.fetch = realFetch; delete process.env.ABACATEPAY_API_KEY; });

  it('desligado sem chave', () => {
    assert.equal(isAbacateConfigured(), false);
  });

  it('preços e prazos por período', () => {
    assert.equal(PIX_PRICES_CENTS.monthly, 2900);
    assert.equal(PIX_PRICES_CENTS.annual, 29000);
    assert.equal(proPeriodDays('monthly'), 30);
    assert.equal(proPeriodDays('annual'), 365);
    assert.equal(normalizePeriod('invalido'), 'monthly');
  });

  it('createPixCharge monta o corpo transparente Pix', async () => {
    process.env.ABACATEPAY_API_KEY = 'abc_dev_teste';
    const seen = mockFetchOnce({ success: true, error: null, data: { id: 'pix_char_x', status: 'PENDING' } });
    const data = await createPixCharge({ amountCents: 2900, description: 'd', metadata: { userId: 'u1' }, expiresInSec: 60 });
    assert.equal(data.id, 'pix_char_x');
    assert.equal(seen.url, 'https://api.abacatepay.com/v2/transparents/create');
    const body = JSON.parse(seen.options.body);
    assert.equal(body.method, 'PIX');
    assert.equal(body.data.amount, 2900);
    assert.equal(seen.options.headers.Authorization, 'Bearer abc_dev_teste');
  });

  it('envelope com erro vira exceção legível', async () => {
    process.env.ABACATEPAY_API_KEY = 'abc_dev_teste';
    mockFetchOnce({ success: false, error: 'Saldo insuficiente', data: null });
    await assert.rejects(() => createPixCharge({ amountCents: 100 }), /Saldo insuficiente/);
  });

  it('checkPixCharge consulta por id na query', async () => {
    process.env.ABACATEPAY_API_KEY = 'abc_dev_teste';
    const seen = mockFetchOnce({ success: true, error: null, data: { id: 'pix_char_x', status: 'PAID' } });
    const data = await checkPixCharge('pix_char_x');
    assert.equal(data.status, 'PAID');
    assert.ok(seen.url.includes('/transparents/check?id=pix_char_x'));
  });

  it('sem chave, criar cobra exceção clara (não chama rede)', async () => {
    let called = false;
    global.fetch = async () => { called = true; throw new Error('não deveria chamar'); };
    await assert.rejects(async () => createPixCharge({ amountCents: 100 }), /não configurado/);
    assert.equal(called, false);
  });
});
