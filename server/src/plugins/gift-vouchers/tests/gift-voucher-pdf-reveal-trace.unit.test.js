// specs/gift-vouchers/gift-vouchers.md rule 26 (loop R13, 2026-11-28) — printing a voucher's code (its PDF, its print sheets) is as audited as « Afficher le code »: one `reveal` movement
// with the author and what was printed, written once the document is built.
const test = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./giftVoucherFixtures');

async function withAdmin(fn) {
  const fixture = fx.buildApi();
  const server = await fx.start(fixture);
  try {
    await fn({ ...fixture, server });
  } finally {
    await server.close();
  }
}

const revealsOf = (api, id) => api.movements.list(id).filter((m) => m.kind === 'reveal').map((m) => [m.amountCents, m.actor, m.note]);

test('rule 26 — the PDF of a voucher adds one reveal movement (« PDF ») with the actor', () => withAdmin(async ({ server, api }) => {
  const v = await fx.issueManual(server);
  assert.deepEqual(revealsOf(api, v.id), []);
  const res = await server.call('GET', `/api/gift-vouchers/${v.id}/pdf`);
  assert.equal(res.status, 200);
  assert.deepEqual(revealsOf(api, v.id), [[0, 'user:7', 'PDF']]);
}));

test('rule 26 — the print sheets of a voucher add one reveal movement (« Impression »), not one per card; a refused print adds none', () => withAdmin(async ({ server, api }) => {
  const v = await fx.issueManual(server);
  const bad = await server.call('GET', `/api/gift-vouchers/${v.id}/print.pdf?mode=recto-verso&perSheet=8&count=0&flip=left-right`);
  assert.equal(bad.status, 400);
  assert.deepEqual(revealsOf(api, v.id), []);
  const res = await server.call('GET', `/api/gift-vouchers/${v.id}/print.pdf?mode=recto-verso&perSheet=8&count=9&flip=left-right`);
  assert.equal(res.status, 200);
  assert.deepEqual(revealsOf(api, v.id), [[0, 'user:7', 'Impression']]);
}));
