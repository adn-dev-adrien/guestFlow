// specs/resources/outside-booking-fiche-page.md rule 32 — the SAS opening asks the provider for the visit's open link, only while the visit is not fully paid: a payment made
// minutes ago is recorded and reported (`onlineCheck.found`), a paid visit asks nothing, a provider that fails or stays silent never blocks the answer (`failed`).
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./visitFixture');
const { createContext } = require('../../sdk/createContext');

let remote = { paid: false };
let reads = 0;
createContext('online-payment', {}).paymentProvider({
  id: 'qonto', label: 'Qonto', errorCode: 'QONTO_API_ERROR', isReady: () => true,
  createLink: async () => ({ id: `rem-${Date.now()}-${Math.random()}`, url: 'https://pay.example/1', status: 'open' }),
  getPayment: async () => {
    reads += 1;
    if (remote instanceof Error) throw remote;
    return remote;
  },
  getLinkStatus: async () => 'open', cancelLink: async () => {},
});

test.beforeEach(() => { remote = { paid: false }; reads = 0; });

async function visitWithLink() {
  const id = f.book();
  await f.call('commit', { id, body: { extras: [f.extra(f.beer, 1)], payment: { tenders: f.card(5000), shortfall: { kind: 'due' } } } });
  const minted = await f.call('mintLink', { id, body: { email: 'client@exemple.fr' } });
  assert.equal(minted.code, 200, JSON.stringify(minted.body));
  return { id, linkId: minted.body.link.id };
}

test('rule 32 — unpaid with an open link, the link paid at the provider: it is recorded at opening and reported as found', async () => {
  const { id } = await visitWithLink();
  const before = await f.call('getVisit', { id });
  assert.deepEqual(before.body.onlineCheck, { checked: true, found: false, failed: false });
  assert.ok(before.body.totals.remainingCents > 0);
  remote = { paid: true, paymentId: 'pay-1', paidAt: `${f.DAY}T09:00:00Z` };
  const opened = await f.call('getVisit', { id });
  assert.deepEqual(opened.body.onlineCheck, { checked: true, found: true, failed: false });
  assert.equal(opened.body.totals.remainingCents, 0);
  assert.equal(opened.body.paymentLink.open, null);
});

test('rule 32 — a visit that is fully paid asks the provider nothing', async () => {
  const id = f.book();
  await f.call('commit', { id, body: { payment: { tenders: f.card(5000), shortfall: null } } });
  const opened = await f.call('getVisit', { id });
  assert.equal(opened.body.totals.remainingCents, 0);
  assert.deepEqual(opened.body.onlineCheck, { checked: false, found: false, failed: false });
  assert.equal(reads, 0);
});

test('rule 32 — unpaid with no open link asks nothing either', async () => {
  const id = f.book();
  await f.call('commit', { id, body: { extras: [f.extra(f.beer, 1)], payment: { tenders: f.card(5000), shortfall: { kind: 'due' } } } });
  const opened = await f.call('getVisit', { id });
  assert.deepEqual(opened.body.onlineCheck, { checked: false, found: false, failed: false });
  assert.equal(reads, 0);
});

test('rule 32 — a provider that fails does not block the SAS: the stored state is answered, `failed` says the check did not happen', async () => {
  const { id } = await visitWithLink();
  remote = new Error('boom');
  const opened = await f.call('getVisit', { id });
  assert.equal(opened.code, 200);
  assert.deepEqual(opened.body.onlineCheck, { checked: true, found: false, failed: true });
  assert.ok(opened.body.totals.remainingCents > 0);
  assert.ok(opened.body.paymentLink.open);
});
