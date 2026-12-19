// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 3 and the manual release of rule 2 — a link paid after the hold was given back holds the voucher again
// for what its balance still covers, or the stay is created with the part that is gone due on the fiche; « Remettre en service » gives one hold back and is refused for a stay.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const fx = require('./redemptionFixture');
const devisModel = require('../../../domains/devis/models/devisModel');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const settlementsModel = require('../../../domains/payments/models/paymentSettlementsModel');
const publicPayment = require('../../../domains/payments/controllers/public/publicPaymentController');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');

const {
  db, api, clock, goLive, issueVoucher, seedQuote, hold,
} = fx;

const quotes = devisModel.buildModel(db);
const movementsOf = (voucherId) => api.movements.list(voucherId).map((m) => [m.kind, m.amountCents]);
const balanceOf = (voucherId) => api.vouchers.find(voucherId).balanceCents;
const setClock = (iso) => { clock.at = new Date(iso); };
const reservations = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

async function pay(quote) {
  const res = { code: 200, body: null, status(code) { res.code = code; return res; }, json(body) { res.body = body; return res; }, set() { return res; } };
  await publicPayment.pay({
    params: { id: String(quote.id) }, body: { token: quote.token }, query: {}, headers: {}, get: () => '',
  }, res);
  return res;
}

const linkPaid = (linkId) => processPaidLink({
  database: db,
  devisModel: quotes,
  paymentLinksModel,
  link: paymentLinksModel.findById(linkId),
  paidPayment: { paid: true, paymentId: `pay-${linkId}`, paidAt: '2026-11-20T10:30:00Z' }, // date-literal-ok: the suite runs on its own clock, never the real today
  sendConfirmation: async () => {},
  emitPluginEvent: () => {},
  notifyPaidAfterCancel: async () => {},
});

const bucketLines = (stayId, bucket) => settlementsModel.listForTarget(stayId, 'bucket', bucket).flatMap((s) => s.tenders.map((t) => [t.method, t.amountCents]));

/** A quote holding a voucher of `cents`, its acompte link minted, then the hold lapsed after 72 h. */
async function lapsedQuote(cents) {
  const { voucherId, code } = issueVoucher(cents);
  const quote = seedQuote({ deposit: 80.4, balance: 187.6 });
  hold(quote.id, code, cents);
  await pay(quote);
  const link = paymentLinksModel.findOpenForReservation(quote.id, 'deposit');
  setClock('2026-11-19T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
  api.releaseLapsedHolds();
  assert.equal(balanceOf(voucherId), cents, 'the hold went back');
  return {
    voucherId, code, quote, link,
  };
}

test.beforeEach(() => {
  goLive();
  setClock('2026-11-15T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
});

test('rule 3 — a link paid after the hold lapsed holds the voucher again and redeems it: the stay is as the guest was quoted', async () => {
  const { voucherId, quote, link } = await lapsedQuote(5000);
  const done = await linkPaid(link.id);
  assert.equal(done.effect, 'converted');
  assert.deepEqual(movementsOf(voucherId).map(([kind]) => kind), ['issue', 'hold', 'release', 'hold', 'release', 'redeem']);
  assert.equal(balanceOf(voucherId), 0);
  const stayId = reservations(quote.id).convertedReservationId;
  assert.deepEqual(bucketLines(stayId, 'deposit'), [['prepaid', 5000], ['card', 3040]]);
});

test('rule 3 — the voucher was used elsewhere meanwhile: the stay is created, the gap is due on the fiche', async () => {
  const { voucherId, code, quote, link } = await lapsedQuote(5000);
  const other = seedQuote();
  assert.equal(hold(other.id, code, 5000).heldCents, 5000);
  const done = await linkPaid(link.id);
  assert.equal(done.effect, 'deposit-booked', 'the money is booked at what the link charged, the quote converted');
  assert.deepEqual(done.amountMismatch, { expectedCents: 8040, receivedCents: 3040, balanceCents: 23760 });
  const stay = reservations(reservations(quote.id).convertedReservationId);
  assert.equal(stay.kind, 'reservation');
  assert.equal(balanceOf(voucherId), 0, 'the voucher is never taken twice');
  assert.equal(movementsOf(voucherId).filter(([kind]) => kind === 'redeem').length, 0);
  assert.equal(Number(stay.depositPaid), 1);
  assert.equal(Number(stay.balanceAmount), 237.6, 'the 50 € the voucher no longer pays are carried by the solde, to collect');
});

test('rule 3 — the voucher was cancelled meanwhile: treated as gone, the stay is created', async () => {
  const { voucherId, quote, link } = await lapsedQuote(5000);
  api.vouchers.setCancelled(voucherId, '2026-11-19T11:00:00Z', { reason: 'test', forced: false }); // date-literal-ok: the suite runs on its own clock, never the real today
  await linkPaid(link.id);
  assert.equal(reservations(reservations(quote.id).convertedReservationId).kind, 'reservation');
  assert.equal(movementsOf(voucherId).filter(([kind]) => kind === 'redeem').length, 0);
});

test('rule 3 — a hold given back because the quote was refused is never taken again', async () => {
  const { voucherId, code } = issueVoucher(5000);
  const quote = seedQuote();
  hold(quote.id, code, 5000);
  api.redemption.release({ devisId: quote.id, reason: 'deleted' });
  assert.equal(api.redemption.reclaim({ devisId: quote.id }), null);
  assert.equal(balanceOf(voucherId), 5000);
});

test('rule 2 — « Remettre en service » gives one hold back with who did it, and is refused twice or once the quote is a stay', async () => {
  const { voucherId, code } = issueVoucher(5000);
  const quote = seedQuote({ deposit: 50, balance: 0 });
  hold(quote.id, code, 2000);
  const holdRow = api.movements.list(voucherId).find((m) => m.kind === 'hold');
  const isConverted = (id) => Boolean(reservations(id).convertedReservationId);
  assert.equal(api.redemption.isReleasable(holdRow, isConverted), true);
  const done = api.redemption.releaseByHand({
    voucherId, movementId: holdRow.id, actor: 'user:3', isConverted,
  });
  assert.deepEqual(done, { ok: true });
  assert.equal(balanceOf(voucherId), 5000);
  const release = api.movements.list(voucherId).find((m) => m.kind === 'release');
  assert.deepEqual([release.actor, release.note], ['user:3', 'manual']);
  assert.equal(api.redemption.releaseByHand({
    voucherId, movementId: holdRow.id, actor: 'user:3', isConverted,
  }).code, 'HOLD_NOT_OPEN');

  const paid = seedQuote({ deposit: 50, balance: 0 });
  hold(paid.id, code, 5000);
  await pay(paid);
  const paidHold = api.movements.list(voucherId).filter((m) => m.kind === 'hold').pop();
  assert.equal(api.redemption.isReleasable(paidHold, isConverted), false);
  assert.equal(api.redemption.releaseByHand({
    voucherId, movementId: paidHold.id, actor: 'user:3', isConverted,
  }).ok, false);
  assert.equal(api.redemption.releaseByHand({
    voucherId, movementId: 99999, actor: 'user:3', isConverted,
  }).code, 'HOLD_NOT_FOUND');
});

test('rule 3 — a manual release followed by a payment within the hour: the voucher is held again and redeemed', async () => {
  const { voucherId, code } = issueVoucher(5000);
  const quote = seedQuote({ deposit: 80.4, balance: 187.6 });
  hold(quote.id, code, 5000);
  await pay(quote);
  const link = paymentLinksModel.findOpenForReservation(quote.id, 'deposit');
  const holdRow = api.movements.list(voucherId).find((m) => m.kind === 'hold');
  api.redemption.releaseByHand({
    voucherId, movementId: holdRow.id, actor: 'user:3', isConverted: () => false,
  });
  await linkPaid(link.id);
  assert.equal(balanceOf(voucherId), 0);
  assert.equal(movementsOf(voucherId).filter(([kind]) => kind === 'redeem').length, 1);
});
