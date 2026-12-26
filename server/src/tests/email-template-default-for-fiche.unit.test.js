// specs/emails/email-automation.md rule 23 — the stay-picker names the e-mail that matches the fiche's state.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildController } = require('../domains/emails/controllers/emailTemplatesController');

const res = () => ({ body: null, json(p) { this.body = p; return this; } });
const keys = ['site_quote', 'reservation_confirmation', 'cancellation_notice', 'deposit_request'];
const rows = keys.map((stableKey, i) => ({ id: i + 1, stableKey, name: stableKey, subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1 }));
const pick = (state, off = []) => {
  const ctl = buildController({ list: () => rows.map((r) => ({ ...r, enabled: off.includes(r.stableKey) ? 0 : 1 })), findById: () => null }, { read: () => ({}), upsert: () => {} },
    { isLive: () => true, editorTokens: () => ({ variables: [], conditions: [] }), reservationState: () => state });
  const r = res();
  ctl.list({ query: { view: 'stay-picker', reservationId: '7' } }, r);
  return r.body.filter((t) => t.isDefault).map((t) => t.stableKey);
};

test('rule 23 — a platform reservation defaults to its confirmation, never the devis', () => {
  assert.deepEqual(pick({ kind: 'reservation', cancelledAt: null }), ['reservation_confirmation']);
});
test('rule 23 — a devis defaults to the devis, a cancelled stay to its notice', () => {
  assert.deepEqual(pick({ kind: 'devis', cancelledAt: null }), ['site_quote']);
  // date-literal-ok: only the presence of a cancellation date matters, nothing compares it with today
  assert.deepEqual(pick({ kind: 'reservation', cancelledAt: '2027-01-01' }), ['cancellation_notice']);
});
test('rule 23 — without a reservation nothing is marked', () => {
  const ctl = buildController({ list: () => rows.map((r) => ({ ...r })), findById: () => null }, { read: () => ({}), upsert: () => {} }, { isLive: () => true, editorTokens: () => ({ variables: [], conditions: [] }) });
  const r = res();
  ctl.list({ query: { view: 'stay-picker' } }, r);
  assert.equal(r.body.some((t) => t.isDefault), false);
});
test('rule 23 — the wanted e-mail switched off: another one is named, never the devis', () => {
  const [named] = pick({ kind: 'reservation', cancelledAt: null }, ['reservation_confirmation']);
  assert.ok(named && named !== 'site_quote' && named !== 'reservation_confirmation', named);
  assert.deepEqual(pick({ kind: 'reservation', cancelledAt: null }, ['reservation_confirmation', 'cancellation_notice', 'deposit_request']), []);
});
