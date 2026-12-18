// specs/devis/devis-send-by-email.md rules 12-13 — a devis typed in the app and a devis already sent are sendable by the operator's hand;
// the automatic website mail keeps its refusals; converted, expired and taken dates are refused to both.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('../plugins/website-booking/tests/siteQuoteFixtures');
const { siteQuoteRefusal, ineligibleReason } = f.siteQuote;
const { todayIso } = require('../shared/localDate');

const judge = (id, opts) => siteQuoteRefusal(f.siteQuote.loadRow(id), f.siteQuote.loadClient(f.siteQuote.loadRow(id)), todayIso(), opts);
const set = (id, sql, ...args) => f.db.prepare(`UPDATE reservations SET ${sql} WHERE id = ?`).run(...args, id);

test('rule 13 — an app-typed devis: sendable by hand, refused to the automatic mail (not-public)', () => {
  const { id } = f.siteDevis('dse-app');
  set(id, 'requestOrigin = NULL');
  assert.equal(judge(id, { manual: true }), null);
  assert.equal(judge(id, { needsAddress: true }).reason, 'not-public');
  assert.equal(ineligibleReason({ row: f.devisRow(id), client: f.siteQuote.loadClient(f.devisRow(id)), todayIso: todayIso() }), 'not-public');
});

test('rule 13 — a sent devis can be sent again by hand; the automatic mail still says handled', () => {
  const { id } = f.siteDevis('dse-sent');
  set(id, "devisStatus = 'sent'");
  assert.equal(judge(id, { manual: true }), null);
  assert.equal(judge(id, { needsAddress: true }).reason, 'handled');
});

test('rule 12 — converted and expired are refused by hand too', () => {
  const converted = f.siteDevis('dse-converted').id;
  set(converted, "devisStatus = 'converted', convertedReservationId = 99999");
  assert.equal(judge(converted, { manual: true }).reason, 'converted');
  const expired = f.siteDevis('dse-expired').id;
  set(expired, 'validUntil = ?', f.day(-3));
  assert.equal(judge(expired, { manual: true }).reason, 'expired');
});

test('rule 12 — nights another stay took: refused by hand with the dates message', () => {
  const { id } = f.siteDevis('dse-taken');
  const row = f.devisRow(id);
  const other = f.db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Autre', 'Client', 'autre-dse@example.fr')").run().lastInsertRowid;
  f.db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, platform) VALUES ('reservation', ?, ?, ?, ?, 2, 300, 'direct')")
    .run(f.pid, other, row.startDate, row.endDate);
  const refusal = judge(id, { manual: true });
  assert.equal(refusal.reason, 'dates-unavailable');
  assert.equal(refusal.httpStatus, 409);
  assert.match(refusal.message, /Ces dates ne sont plus disponibles/);
});
