// specs/resources/outside-booking-fiche-page.md rule 38 — the arrival SAS recap's fourth settlement choice « En fin de séance » (the stay's « En fin de séjour »,
// specs/sas/defer-arrival-complement-to-checkout.md): the arrival complement is deferred and every payload then presents ONE merged « Complément de fin de séance » (arrival + end),
// one detail, one total, one « payé ».
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const sale = (id, body) => f.callPage('writeSale', { id, body });
const keys = (page) => page.summary.buckets.map((b) => [b.key, b.label, b.totalCents]);

test('rule 38 — the arrival commit with the deferral files its extras under « Complément de fin de séance »: no arrival row, one merged bucket', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const arrived = await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)], deferComplementToEnd: true } });
  assert.equal(arrived.code, 200);
  assert.equal(arrived.body.visit.deferComplementToEnd, true);
  assert.deepEqual(arrived.body.visit.buckets.map((b) => b.key), ['seance', 'end']);
  const page = await fiche(id);
  assert.deepEqual(keys(page), [['seance', 'Séance', 5000], ['end', 'Complément de fin de séance', 400]]);
  assert.deepEqual(page.ledger.rows.map((r) => r.key), ['seance', 'end']);
  assert.equal(page.deferComplementToEnd, true);
  assert.ok(page.history.some((h) => h.text.includes('reporté en fin de séance')));
});

test('rule 38 — what is sold after the arrival joins the same bucket: one detail, one total, one « payé »', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)], deferComplementToEnd: true } });
  await sale(id, { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 1 }] });
  const page = await fiche(id);
  const merged = page.summary.buckets.find((b) => b.key === 'end');
  assert.deepEqual([merged.totalCents, merged.lines.map((l) => l.label)], [1050, ['Limonade', 'Bière locale']]);
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(6050), shortfall: null } });
  const [paid] = (await fiche(id)).ledger.rows;
  assert.deepEqual([paid.key, paid.state, paid.paidCents, paid.remainingCents], ['seance+end', 'paid', 6050, 0], 'one payment settled both buckets: one row');
});

test('rule 38 — the draft the recap quotes shows the merged bucket before anything is written', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const quoted = await f.call('quote', { id, body: { extras: [f.extra(f.lemonade, 1)], deferComplementToEnd: true } });
  assert.deepEqual(quoted.body.buckets.map((b) => [b.key, b.totalCents]), [['seance', 5000], ['end', 400]]);
  const kept = await f.call('quote', { id, body: { extras: [f.extra(f.lemonade, 1)], deferComplementToEnd: false } });
  assert.deepEqual(kept.body.buckets.map((b) => [b.key, b.totalCents]), [['seance', 5000], ['arrival', 400]]);
  assert.equal(f.row(id).arrivalDeferred, 0, 'a quote writes nothing');
});

test('rule 38 — the merged bucket has one « Montant ajusté », absorbed over arrival and end lines; the arrival key is refused while deferred', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)], deferComplementToEnd: true } });
  await sale(id, { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 1 }] });
  assert.equal((await sale(id, { ledger: { end: 800 } })).code, 200);
  const page = await fiche(id);
  assert.deepEqual([page.summary.buckets.find((b) => b.key === 'end').totalCents, page.ledger.rows.find((r) => r.key === 'end').amountEdit.adjusted], [800, true]);
  const refused = await sale(id, { ledger: { arrival: 100 } });
  assert.deepEqual([refused.code, refused.body.code], [409, 'ARRIVAL_DEFERRED']);
});

test('rule 38 — the fiche takes the choice back: the arrival lines return to their own row and the freezes of the two buckets are given back', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)], deferComplementToEnd: true } });
  await sale(id, { ledger: { end: 100 } });
  assert.equal((await sale(id, { deferComplementToEnd: false })).code, 200);
  const page = await fiche(id);
  assert.deepEqual(keys(page), [['seance', 'Séance', 5000], ['arrival', 'Complément d’arrivée', 400]]);
  assert.equal(page.deferComplementToEnd, false);
  assert.equal(f.row(id).ledgerEndCents, null);
});

test('rule 38 — the choice is a boolean: anything else is refused before the model', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  assert.equal((await f.call('commit', { id, body: { deferComplementToEnd: 'oui' } })).code, 400);
  assert.equal((await sale(id, { deferComplementToEnd: 1 })).code, 400);
});
