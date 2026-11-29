require('./isolatedDb');
// specs/emails/site-quote-email.md rule 5 (loop r3, RL3-5) — the preview, the manual send and the automatic dispatch share ONE
// refusal (`siteQuoteMail.siteQuoteRefusal`): a mail that cannot leave shows why in the preview, and the send answers the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

function closedCases() {
  const stay = f.request('sym-taken@example.fr');
  const taken = stay.body.data.requestId;
  const row = f.devisRow(taken);
  const other = f.db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Autre', 'Client', 'autre-sym@example.fr')").run().lastInsertRowid;
  f.db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, platform) VALUES ('reservation', ?, ?, ?, ?, 2, 300, 'direct')")
    .run(f.pid, other, row.startDate, row.endDate);
  f.db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(f.day(20), taken);

  const converted = f.siteDevis('sym-converted').id;
  f.db.prepare("UPDATE reservations SET devisStatus = 'converted', convertedReservationId = 99999 WHERE id = ?").run(converted);
  const handled = f.siteDevis('sym-handled').id;
  f.db.prepare("UPDATE reservations SET devisStatus = 'sent' WHERE id = ?").run(handled);
  const operator = f.siteDevis('sym-operator').id;
  f.db.prepare('UPDATE reservations SET requestOrigin = NULL WHERE id = ?').run(operator);
  // date-literal-ok: a stay far in the future, nothing compares it with today
  const reservation = Number(f.db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, platform) VALUES ('reservation', ?, ?, '2029-05-01', '2029-05-03', 2, 300, 'direct')")
    .run(f.pid, other).lastInsertRowid);
  return [
    ['dates taken', taken, /Ces dates ne sont plus disponibles/],
    ['converted', converted, /devenu une réservation/],
    ['handled', handled, /déjà été envoyé ou accepté/],
    ['operator devis', operator, /ne vient pas du site/],
    ['reservation', reservation, /ne part que pour un devis du site/],
  ];
}

test('rule 5: preview refusal = send answer, over a reservation, a converted devis, an operator devis, a handled devis and taken dates; no mail goes', async () => {
  f.setMode('manual');
  const { deps } = f.senderDeps();
  const { controller, mails } = f.manualController(deps);
  for (const [label, id, message] of closedCases()) {
    const preview = f.res();
    controller.preview({ query: { reservationId: String(id), templateId: String(f.templateId()) } }, preview);
    assert.equal(preview.body.refusal && preview.body.refusal.error, 'SITE_QUOTE_CLOSED', `${label}: the preview carries the refusal`);
    assert.match(preview.body.refusal.message, message, label);
    const out = f.res();
    // eslint-disable-next-line no-await-in-loop
    await f.withProvider(f.fakeProvider(), () => controller.send({ body: { reservationId: id, templateId: f.templateId() }, query: {} }, out));
    assert.equal(out.statusCode, 409, label);
    assert.equal(out.body.error, preview.body.refusal.error, label);
    assert.equal(out.body.message, preview.body.refusal.message, `${label}: same message`);
  }
  assert.equal(mails.length, 0);
});

test('rule 5: an open devis has no refusal', () => {
  f.setMode('manual');
  const { id } = f.siteDevis('sym-open');
  const { deps } = f.senderDeps();
  const { controller } = f.manualController(deps);
  const preview = f.res();
  controller.preview({ query: { reservationId: String(id), templateId: String(f.templateId()) } }, preview);
  assert.equal(preview.body.refusal, null);
});
