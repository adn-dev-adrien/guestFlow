// specs/payments/complement-payment-request.md rules 3 and 5 — the guest-app basket link and the stay's complement request are two objects of one link type:
// retiring the request for a new amount leaves the basket link open, and the ledger row never takes the basket link for the request.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { shimReadViews } = require('./readViewsFixture');

const { ensurePaymentLink } = require('../domains/payments/utils/paymentRequestService');
const { buildModel } = require('../domains/payments/models/paymentLinksModel');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

function seed() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(SCHEMA);
  require('../migrations/steps/baselineSeeds').ensureLineSequencesAndVatPeriod(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jean', 'Dupont')").run();
  const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, complementAmount, complementDeferredToCheckout, complementPaid)
    VALUES ('reservation', 1, 1, '2099-07-06', '2099-07-09', 2, 1200, 120, 0, 0)`).run().lastInsertRowid);
  return { db, id, links: buildModel(db) };
}

const mint = (db, links) => ({
  database: db, paymentLinksModel: links, vatRateFor: () => 10,
  resolveAmountCents: (id, type, row) => Math.round(Number(row.complementAmount || 0) * 100),
  now: () => new Date('2099-07-01T10:00:00Z'),
  provider: { id: 'qonto', createLink: async () => ({ id: `pl_${Math.random()}`, url: 'https://pay.example.test/x', status: 'open' }) },
});

test('rule 3 — a new complement amount retires the request link only: the open basket link stays open', async () => {
  const { db, id, links } = seed();
  const deps = mint(db, links);
  const basket = await ensurePaymentLink(deps, id, 'complement', { basket: { source: 'shop', ref: 1, title: 'Petit-déjeuner', lines: [{ title: 'Panier', amountCents: 2500 }] } });
  const request = await ensurePaymentLink(deps, id, 'complement');
  assert.equal(request.amountCents, 12000);
  const retired = links.retireForAmountChange(id, 'complement', 30000);
  assert.deepEqual(retired.map((l) => l.id), [request.id]);
  assert.equal(links.findById(basket.id).status, 'open');
  assert.equal(links.findById(request.id).status, 'cancelled');
});

test('rule 3 — the ledger row offers the request while only a basket link exists, and never offers « Renvoyer » for it', () => {
  const row = { id: 9, kind: 'reservation', startDate: '2099-07-06', endDate: '2099-07-09', finalPrice: 1200, depositAmount: 0, balanceAmount: 1020, complementAmount: 180, complementPaid: 0, depositDisabled: 1 };
  const build = (links) => buildLedger({ row, links, canRequest: true, today: '2099-07-01', stored: true }).rows.find((r) => r.key === 'complement');
  const basketOpen = { id: 3, type: 'complement', status: 'open', amountCents: 2500, basketJson: '{"source":"shop","ref":"1"}', createdAt: '2099-06-30 10:00:00' };
  assert.deepEqual(build([basketOpen]).detail.request, { type: 'complement', label: 'Envoyer la demande de complément' });
  const basketGone = { ...basketOpen, status: 'cancelled', cancelReason: 'validity' };
  assert.equal(build([basketGone]).detail.link?.resend, undefined);
  const own = { id: 4, type: 'complement', status: 'open', amountCents: 18000, basketJson: null, createdAt: '2099-06-30 11:00:00' };
  const shown = build([basketOpen, own]).detail;
  assert.equal(shown.link.status, 'open');
  assert.equal(shown.request, undefined);
});
