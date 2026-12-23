// specs/platforms/airbnb-scheduled-messages.md rules 5-10 — the four cards of a property, their Airbnb schedule, the lines meant for an e-mail,
// and the stale mark once the rendered text differs from the copied one. Fictitious data.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const sm = require('../scheduledMessages');

function fixture({ link = { urlFor: (propertyId, code) => `https://app.example.com/a/${code}` }, texts = {} } = {}) {
  const db = new Database(':memory:');
  sm.copyMigrations[0].up(db);
  const calls = [];
  const deps = {
    properties: () => [{ id: 1, name: 'Gîte' }],
    render: (args) => {
      calls.push(args);
      return { ok: true, text: texts[args.stableKey] || `Bonjour [Prénom du voyageur]\nRépondez simplement à ce mail.\n${args.extraTokens.stayAppUrl}`, leftOut: ['Montant du séjour'] };
    },
    link,
    copies: sm.copiesTable(db),
  };
  return { deps, calls, db };
}

test('rule 5: one card per message — Confirmation, J-7, J-2, J+1 — with the Airbnb schedule to pick', () => {
  const { deps } = fixture();
  const [property] = sm.build(deps).properties;
  assert.deepEqual(property.messages.map((m) => [m.key, m.title, m.schedule]), [
    ['confirmation', 'Confirmation', "5 minutes après la réservation d'un voyageur"],
    ['j7', 'J-7', 'Heure personnalisée · Arrivée · 7 jours avant · 10:00'],
    ['j2', 'J-2', 'Heure personnalisée · Arrivée · 2 jours avant · 10:00'],
    ['j1', 'J+1', 'Heure personnalisée · Départ · 1 jour après · 10:00'],
  ]);
  assert.deepEqual(property.messages.map((m) => m.state), ['never', 'never', 'never', 'never']);
});

test('rule 6: the templates are the four stay e-mails, the guest’s variables go as Airbnb’s shortcodes, the link carries the code marker', () => {
  const { deps, calls } = fixture();
  sm.build(deps);
  assert.deepEqual(calls.map((c) => c.stableKey), ['reservation_confirmation', 'arrival_reminder_7d', 'arrival_reminder_1d', 'guest_thanks_j1']);
  assert.equal(calls[0].markers.clientFirstName, '[Prénom du voyageur]');
  assert.equal(calls[0].markers.reservationNumber, '[Code de confirmation]');
  assert.equal(calls[0].markers.arrivalDateLabel, "[Date d'arrivée]");
  assert.equal(calls[0].extraTokens.stayAppUrl, 'https://app.example.com/a/[Code de confirmation]');
  assert.equal(calls[0].extraFlags.hasStayApp, true);
  assert.equal(calls[0].extraFlags.isDirectStay, false, 'an Airbnb stay is no direct sale: the amount line goes');
});

// specs/emails/stay-app-from-booking.md rule 11
test('rule 11: the confirmation card carries the /a/ link when the template writes the app paragraph, and no amount', () => {
  const { renderPlatformMessage } = require('../../../domains/emails/utils/platformMessageRender');
  const template = { subject: 'Confirmé', body: '{{#if isDirectStay}}Montant : {{finalPrice}}\n{{/if}}{{#if hasStayApp}}Votre appli : {{stayAppUrl}}{{/if}}' };
  const { deps } = fixture();
  deps.render = (args) => ({ ok: true, ...renderPlatformMessage({ template, ...args }) });
  const card = sm.build(deps).properties[0].messages[0];
  assert.equal(card.text.trim().split('\n').pop(), 'Votre appli : https://app.example.com/a/[Code de confirmation]');
  assert.ok(!card.text.includes('Montant'));
  assert.ok(!card.leftOut.includes('Si vente directe'));
});

test('rule 7: what was left out is listed on the card', () => {
  const { deps } = fixture();
  assert.deepEqual(sm.build(deps).properties[0].messages[0].leftOut, ['Montant du séjour']);
});

test('rule 8: a line about an e-mail is flagged, not rewritten', () => {
  const { deps } = fixture();
  const card = sm.build(deps).properties[0].messages[0];
  assert.deepEqual(card.emailLines, ['Répondez simplement à ce mail.']);
  assert.match(card.text, /Répondez simplement à ce mail\./);
});

test('edge: a property outside the guest app has no link, and its card says so by hasStayApp false', () => {
  const { deps } = fixture({ link: { urlFor: () => '', hostSet: () => true } });
  const [property] = sm.build(deps).properties;
  assert.equal(property.hasStayApp, false);
  assert.equal(property.hostSet, true);
});

test('edge: without the guest host the cards show no text', () => {
  const { deps } = fixture({ link: { urlFor: () => '', hostSet: () => false } });
  const [property] = sm.build(deps).properties;
  assert.equal(property.hostSet, false);
  assert.deepEqual(property.messages.map((m) => [m.state, m.text]), Array(4).fill(['noHost', undefined]));
});

test('edge: without the guest app plugin the texts still render, with no link', () => {
  const { deps } = fixture({ link: null });
  const [property] = sm.build(deps).properties;
  assert.equal(property.hasStayApp, false);
  assert.equal(property.messages[0].state, 'never');
});

test('rule 10: « Copier » stores the hash of the text as it is; a later edit of the template shows the card stale, a recopy clears it', () => {
  const texts = { arrival_reminder_7d: 'Version 1' };
  const first = fixture({ texts });
  const j7 = () => sm.build(first.deps).properties[0].messages.find((m) => m.key === 'j7');
  const copiedAt = new Date().toISOString();
  const done = sm.markCopied({ propertyId: '1', key: 'j7', textHash: j7().textHash, ...first.deps, now: () => copiedAt });
  assert.deepEqual(done, { ok: true, copiedAt });
  assert.equal(j7().state, 'copied');
  assert.equal(j7().copiedAt, copiedAt);
  const shown = j7().textHash;
  texts.arrival_reminder_7d = 'Version 2';
  assert.equal(j7().state, 'stale');
  assert.deepEqual(sm.markCopied({ propertyId: 1, key: 'j7', textHash: shown, ...first.deps }), { ok: false, status: 409, reason: 'CHANGED' }, 'a text copied before the edit is not « Copié »');
  assert.equal(j7().state, 'stale');
  assert.equal(sm.markCopied({ propertyId: 1, key: 'j7', textHash: j7().textHash, ...first.deps }).ok, true);
  assert.equal(j7().state, 'copied');
  assert.equal(sm.build(first.deps).properties[0].messages.find((m) => m.key === 'j2').state, 'never', 'the other cards are not touched');
});

test('« Copier » refuses an unknown message, an unknown property and a card with no text', () => {
  const ok = fixture();
  assert.deepEqual(sm.markCopied({ propertyId: 1, key: 'j9', ...ok.deps }), { ok: false, status: 404 });
  assert.deepEqual(sm.markCopied({ propertyId: 2, key: 'j7', ...ok.deps }), { ok: false, status: 404 });
  const noHost = fixture({ link: { urlFor: () => '', hostSet: () => false } });
  assert.deepEqual(sm.markCopied({ propertyId: 1, key: 'j7', ...noHost.deps }), { ok: false, status: 409 });
});
