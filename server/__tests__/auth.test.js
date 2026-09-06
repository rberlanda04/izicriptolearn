// Smoke tests do módulo de autenticação — puro, sem Firestore/rede.
// Roda com: npm test  (node --test, sem dependências novas)
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-only';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  authenticate,
  requireAdmin,
  resetTokenStatus,
} = require('../src/auth');

function mockRes() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

describe('auth', () => {
  it('hash + verify roundtrip', async () => {
    const hash = await hashPassword('minha-senha-123');
    assert.equal(await verifyPassword('minha-senha-123', hash), true);
    assert.equal(await verifyPassword('senha-errada', hash), false);
  });

  it('sign + verify preservam sub/role/plan', () => {
    const token = signToken({ id: 'u1', role: 'student', plan: 'free' });
    const decoded = verifyToken(token);
    assert.equal(decoded.sub, 'u1');
    assert.equal(decoded.role, 'student');
    assert.equal(decoded.plan, 'free');
  });

  it('authenticate: 401 sem token', () => {
    const res = mockRes();
    let nextCalled = false;
    authenticate({ headers: {} }, res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
  });

  it('authenticate: 401 com token inválido', () => {
    const res = mockRes();
    let nextCalled = false;
    authenticate({ headers: { authorization: 'Bearer invalido' } }, res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
  });

  it('authenticate: next() com token válido', () => {
    const token = signToken({ id: 'u2', role: 'admin', plan: 'pro' });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = mockRes();
    let nextCalled = false;
    authenticate(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.user.sub, 'u2');
  });

  it('requireAdmin: 403 p/ student, passa p/ admin', () => {
    const denied = mockRes();
    let nextCalled = false;
    requireAdmin({ user: { role: 'student' } }, denied, () => { nextCalled = true; });
    assert.equal(denied.statusCode, 403);
    assert.equal(nextCalled, false);

    nextCalled = false;
    requireAdmin({ user: { role: 'admin' } }, mockRes(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);
  });
});

describe('resetTokenStatus', () => {
  const NOW = 1_700_000_000_000;
  it('ok / used / expired / missing', () => {
    assert.equal(resetTokenStatus({ used: false, expiresAt: new Date(NOW + 60000) }, NOW), 'ok');
    assert.equal(resetTokenStatus({ used: true, expiresAt: new Date(NOW + 60000) }, NOW), 'used');
    assert.equal(resetTokenStatus({ used: false, expiresAt: new Date(NOW - 1000) }, NOW), 'expired');
    assert.equal(resetTokenStatus(null, NOW), 'missing');
  });
  it('aceita Timestamp do Firestore (toDate)', () => {
    const ts = { toDate: () => new Date(NOW + 60000) };
    assert.equal(resetTokenStatus({ used: false, expiresAt: ts }, NOW), 'ok');
  });
});
