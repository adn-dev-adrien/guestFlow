// specs/resources/outside-booking-fiche-page.md rule 39 (amended 2026-12-01) — « Envoyer un lien de paiement » of the departure SAS: the added lines are first written on the document
// WITHOUT stamping the departure (`stamp: false`, same refusals and locks), the link is minted on them; « Valider et terminer » stamps later. Review finding: the link was disabled while lines
// were added and the only save stamped the departure, which locks the visit for the reception.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const departure = (id, body) => f.callPage('commitDeparture', { id, body });

test('rule 39 — stamp:false writes the end lines and leaves the visit un-departed; a later commit stamps it', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } });
  const written = await departure(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }], stamp: false });
  assert.equal(written.code, 200, JSON.stringify(written.body));
  assert.deepEqual([written.body.departure.departure.done, written.body.departure.collect.endCents], [false, 650]);
  assert.equal(f.callHourly('getOne', { id }).body.departureSasDone, false);
  const stamped = await departure(id, {});
  assert.equal(stamped.code, 200);
  assert.equal(stamped.body.departure.departure.done, true);
  assert.equal(stamped.body.departure.collect.endCents, 650, 'the written line is still due');
});

test('rule 39 — stamp must be a boolean', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: {} });
  const refused = await departure(id, { stamp: 'no' });
  assert.deepEqual([refused.code, refused.body.code], [400, 'INVALID_PAYLOAD']);
});
