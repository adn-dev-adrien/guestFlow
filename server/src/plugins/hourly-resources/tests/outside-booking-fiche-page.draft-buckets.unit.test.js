// specs/resources/outside-booking-fiche-page.md rules 29, 36, 37 — the draft preview of a STORED visit edited after its arrival files each stored line under the bucket it was sold into (new draft
// lines under the moment's), so a « Séance » freeze never subtracts the arrival or end options. Review finding: the preview put every option in « Séance » and could raise a
// LEDGER_AMOUNT_TOO_LOW the save would not.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const towel = Number(f.db.prepare('INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES (?, ?, ?, ?, ?)').run('Serviette aperçu', 10, 'per_stay', 1, 'drinks').lastInsertRowid);
const sale = (id, body) => f.callPage('writeSale', { id, body });

test('rule 36 — preview of an arrived visit: stored arrival and end options keep their bucket, a Séance freeze of 60 € is not lowered by them', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } })).code, 200);
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(towel), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 1 }] })).code, 200);
  const row = f.row(id);
  const body = {
    bookingId: id, resourceId: row.resourceId, date: row.date, startTime: row.startTime, endTime: row.endTime,
    options: [{ articleRef: optionRef(towel), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 1 }],
    ledger: { seance: 6000 },
  };
  const out = f.callHourly('preview', { body }).body;
  assert.equal(out.summaryRefusals, undefined, JSON.stringify(out.summaryRefusals));
  assert.deepEqual(Object.fromEntries(out.summary.buckets.map((b) => [b.key, b.totalCents])), { seance: 6000, arrival: 1000, end: 650 });
  assert.equal(out.summary.session.totalCents, 6000);
});

test('rule 36 — a line new to the draft of an arrived visit is filed under the end of the session', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: {} });
  const row = f.row(id);
  const out = f.callHourly('preview', { body: { bookingId: id, resourceId: row.resourceId, date: row.date, startTime: row.startTime, endTime: row.endTime, options: [{ articleRef: optionRef(f.beer), quantity: 1 }] } }).body;
  assert.deepEqual(out.summary.buckets.map((b) => b.key), ['seance', 'end']);
});
