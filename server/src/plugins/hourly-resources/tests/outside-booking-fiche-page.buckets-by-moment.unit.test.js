// specs/resources/outside-booking-fiche-page.md rules 36 and 41 — a visit's money is split by the moment each line was sold, as a stay's is: « Séance » (the booking: the session and what was
// chosen before the arrival), « Complément d'arrivée » (what the arrival SAS added), « Complément de fin de séance » (what was sold after the arrival). The server files the line when it sells it;
// the ledger has one row per non-empty bucket and the summary the same groups, each with its lines, total, paid and remaining.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');
const visitBuckets = require('../visitBuckets');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const sale = (id, body) => f.callPage('writeSale', { id, body });

test('rule 36 — before the arrival everything is « Séance »: one bucket, one ledger row', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] });
  const page = await fiche(id);
  assert.deepEqual(page.summary.buckets.map((b) => [b.key, b.label, b.group, b.totalCents]), [['seance', 'Séance', 'Séance', 5650]]);
  assert.deepEqual(page.ledger.rows.map((r) => [r.key, r.label, r.amountCents]), [['seance', 'Séance', 5650]]);
  assert.ok(page.lines.every((line) => line.bucket === 'seance'));
});

test('rule 36 — the arrival SAS\'s extras are « Complément d\'arrivée », a fiche sale once arrived is « Complément de fin de séance »; each is a row and a group of the summary', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)] } })).code, 200);
  await sale(id, { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 1 }] });
  const page = await fiche(id);
  assert.deepEqual(page.summary.buckets.map((b) => [b.key, b.label, b.group, b.totalCents]), [
    ['seance', 'Séance', 'Séance', 5000], ['arrival', 'Complément d’arrivée', 'À l’arrivée', 400], ['end', 'Complément de fin de séance', 'En fin de séance', 650],
  ]);
  assert.deepEqual(page.ledger.rows.map((r) => [r.key, r.label, r.amountCents]), [['seance', 'Séance', 5000], ['arrival', 'Complément d’arrivée', 400], ['end', 'Complément de fin de séance', 650]]);
  assert.deepEqual(page.summary.buckets.map((b) => b.lines.map((l) => l.label)), [['Bain fictif'], ['Limonade'], ['Bière locale']]);
  assert.equal(page.summary.buckets.reduce((sum, b) => sum + b.totalCents, 0), page.summary.totalCents, 'the buckets move no total');
  assert.deepEqual(page.lines.map((line) => [line.label, line.bucket]), [['Bain fictif', 'seance'], ['Limonade', 'arrival'], ['Bière locale', 'end']]);
});

test('rule 36 — the session\'s own lines stay « Séance » when the arrival SAS sells them: the booking is the session', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  assert.equal((await f.call('commit', { id, body: { extras: [f.extra(f.beer, 1)] } })).code, 200);
  const page = await fiche(id);
  assert.deepEqual(page.summary.buckets.map((b) => [b.key, b.totalCents]), [['seance', 5000], ['arrival', 650]]);
});

test('rule 36 — a quantity changed from the fiche keeps the line in the bucket it was sold into (no line moves between moments)', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(f.beer, 1)] } });
  await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }] });
  const page = await fiche(id);
  assert.deepEqual(page.summary.buckets.map((b) => [b.key, b.totalCents]), [['seance', 5000], ['arrival', 1300]]);
});

test('rule 36 — what a bucket is paid: payments are the document\'s and fill the lines in sale order, each row reads its own paid and remaining', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)] } });
  await sale(id, { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 1 }] });
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(5400), shortfall: { kind: 'due' } } });
  const page = await fiche(id);
  assert.deepEqual(page.ledger.rows.map((r) => [r.key, r.state, r.paidCents, r.remainingCents]), [['seance+arrival', 'paid', 5400, 0], ['end', 'due', 0, 650]], 'one payment settled two buckets: one row');
  assert.equal(page.ledger.rows[0].label, 'Séance + complément d’arrivée');
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.cash(650), shortfall: null } });
  assert.deepEqual((await fiche(id)).ledger.rows.map((r) => r.state), ['paid', 'paid']);
});

test('rule 36 — a line is filed by the source it was sold with: the arrival and end sources, every other source being the booking\'s', () => {
  assert.deepEqual(['visit', 'visit-arrival', 'visit-end', 'site', 'payment-link', 'paidElsewhere', undefined].map(visitBuckets.bucketOfSource), ['seance', 'arrival', 'end', 'seance', 'seance', 'seance', 'seance']);
});

test('rule 36 — the reception projection of the bucket filing is the pure function: cancelled lines count nowhere, an empty bucket has no entry', () => {
  const lines = [
    { id: 1, label: 'Séance', totalCents: 5000, settledCents: 0, source: 'visit', status: 'due' },
    { id: 2, label: 'Retirée', totalCents: 900, settledCents: 0, source: 'visit-arrival', status: 'cancelled' },
  ];
  assert.deepEqual(visitBuckets.bucketsOf(lines).map((b) => [b.key, b.totalCents]), [['seance', 5000]]);
});
