// specs/payments/complement-payment-request.md rules 1-5 — a link that asks the stay's own arrival complement:
// minted at the stored amount, reused while valid, never the guest-order basket link, refused when there is nothing
// to collect online; its payment marks the complement paid.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { shimReadViews } = require('./readViewsFixture');

const { ensurePaymentLink } = require('../domains/payments/utils/paymentRequestService');
const { buildModel } = require('../domains/payments/models/paymentLinksModel');
const { applyPaidEffect } = require('../domains/payments/utils/paymentPollRunner');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

function seed(over = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(SCHEMA);
  require('../migrations/steps/baselineSeeds').ensureLineSequencesAndVatPeriod(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jean', 'Dupont')").run();
  const cols = { kind: 'reservation', complementAmount: 180, ...over };
  const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, complementAmount, complementDeferredToCheckout, complementPaid)
    VALUES (@kind, 1, 1, '2099-07-06', '2099-07-09', 2, 1200, @complementAmount, @deferred, @paid)`).run({ deferred: 0, paid: 0, ...cols }).lastInsertRowid);
  return { db, id, links: buildModel(db) };
}

function deps(db, links) {
  const created = [];
  return {
    created,
    deps: {
      database: db, paymentLinksModel: links, vatRateFor: () => 10,
      resolveAmountCents: (id, type, row) => Math.round(Number(row.complementAmount || 0) * 100),
      now: () => new Date('2099-07-01T10:00:00Z'),
      provider: { id: 'qonto', createLink: async (args) => { created.push(args); return { id: `pl_${created.length}`, url: `https://pay.example.test/${created.length}`, status: 'open' }; } },
    },
  };
}

test('rule 1: the link asks the stored complement, once, and is reused', async () => {
  const { db, id, links } = seed();
  const { deps: d, created } = deps(db, links);
  const first = await ensurePaymentLink(d, id, 'complement');
  assert.equal(first.amountCents, 18000);
  const again = await ensurePaymentLink(d, id, 'complement');
  assert.equal(again.reused, true);
  assert.equal(created.length, 1);
});

test('rule 1: a guest-order basket link is never taken for the stay complement request', async () => {
  const { db, id, links } = seed();
  const { deps: d, created } = deps(db, links);
  await ensurePaymentLink(d, id, 'complement', { basket: { source: 'shop', ref: 1, title: 'Commande', lines: [{ title: 'Cidre', amountCents: 500 }] } });
  const request = await ensurePaymentLink(d, id, 'complement');
  assert.equal(request.reused, false);
  assert.equal(request.amountCents, 18000);
  assert.equal(created.length, 2);
});

test('rule 2: nothing to collect online is refused before any provider call', async () => {
  for (const [over, code] of [[{ complementAmount: 0 }, 'ZERO_AMOUNT'], [{ paid: 1 }, 'ALREADY_PAID'], [{ deferred: 1 }, 'COMPLEMENT_AT_CHECKOUT'], [{ kind: 'devis' }, 'NOT_A_STAY']]) {
    const { db, id, links } = seed(over);
    const { deps: d, created } = deps(db, links);
    await assert.rejects(ensurePaymentLink(d, id, 'complement'), (e) => e.error === code, code);
    assert.equal(created.length, 0);
  }
});

test('rule 5: the paid link marks the complement paid, at the link date, traced as paid by link', async () => {
  const { db, id, links } = seed();
  const { deps: d } = deps(db, links);
  const minted = await ensurePaymentLink(d, id, 'complement');
  const link = links.findById(minted.id);
  const done = applyPaidEffect({ database: db, devisModel: null, link: { ...link, amountCents: 18000 }, paidDate: '2099-07-02' });
  assert.equal(done.effect, 'complement-booked');
  const row = db.prepare('SELECT complementPaid, complementPaidDate FROM reservations WHERE id = ?').get(id);
  assert.equal(row.complementPaid, 1);
  assert.equal(row.complementPaidDate, '2099-07-02');
  assert.match(JSON.stringify(db.prepare('SELECT * FROM reservation_history WHERE reservationId = ?').all(id)), /payé par un lien de paiement/);
  const second = applyPaidEffect({ database: db, devisModel: null, link: { ...link, amountCents: 18000 }, paidDate: '2099-07-02' });
  assert.equal(second.effect, 'double-payment');
});

test('rules 1, 6 (specs/payments/complement-payment-request.md rule 6): the ledger offers the request on an unpaid arrival complement, then the resend once the link lapsed', () => {
  const row = { id: 9, kind: 'reservation', startDate: '2099-07-06', endDate: '2099-07-09', finalPrice: 1200, depositAmount: 0, balanceAmount: 1020, complementAmount: 180, complementPaid: 0, depositDisabled: 1 };
  const build = (links, extra = {}) => buildLedger({ row, links, canRequest: true, today: '2099-07-01', stored: true, ...extra });
  const rowOf = (ledger) => ledger.rows.find((r) => r.key === 'complement');
  assert.deepEqual(rowOf(build([])).detail.request, { type: 'complement', label: 'Envoyer la demande de complément' });
  assert.equal(rowOf(build([], { canRequest: false })).detail?.request, undefined);
  const lapsed = [{ id: 1, type: 'complement', status: 'expired', amountCents: 18000, createdAt: '2099-06-20 10:00:00', cancelReason: 'validity' }];
  const detail = rowOf(build(lapsed)).detail;
  assert.equal(detail.request, undefined);
  assert.equal(detail.link.resend.type, 'complement');
});
