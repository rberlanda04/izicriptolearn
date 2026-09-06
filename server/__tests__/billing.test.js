// Smoke tests do billing com Stripe DESLIGADO (default do .env local).
// Garante o comportamento "inerte": nunca finge cobrança sem chave.
// Roda com: npm test  (node --test, sem dependências novas)
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_PRICE_ID_PRO;
delete process.env.STRIPE_PRICE_ID_PRO_ANNUAL;

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  isBillingConfigured,
  isAnnualConfigured,
  createCheckoutSession,
} = require('../src/billing');

describe('billing (desconfigurado)', () => {
  it('reporta cobrança desligada', () => {
    assert.equal(isBillingConfigured(), false);
    assert.equal(isAnnualConfigured(), false);
  });

  it('checkout rejeita sem fingir pagamento', async () => {
    await assert.rejects(
      () => createCheckoutSession({ id: 'u1', email: 'a@b.c' }, 'monthly'),
      /não configurado/
    );
  });
});
