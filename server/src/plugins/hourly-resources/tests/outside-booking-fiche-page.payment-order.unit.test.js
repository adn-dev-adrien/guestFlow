// specs/resources/outside-booking-fiche-page.md rules 27, 36 — the money files in the order of the buckets (Séance, arrival, end), whatever the order the lines were written in, and each row's
// « Marquer payé » is checked against what is owed up to and including its bucket. Review finding: a session re-sold after the arrival (new slot, people change) came after the arrival lines, so a
// partial payment paid the complement first, and every row's due was the whole document's reste.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const towel = Number(f.db.prepare('INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES (?, ?, ?, ?, ?)').run('Serviette ordre', 10, 'per_stay', 1, 'drinks').lastInsertRowid);

async function arrivedOwingBoth() {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } })).code, 200);
  return id;
}

test('rule 36 — each row\'s « Marquer payé » is due up to and including its bucket', async () => {
  const id = await arrivedOwingBoth();
  const rows = (await fiche(id)).ledger.rows.filter((row) => row.action && row.action.kind === 'mark');
  assert.deepEqual(rows.map((row) => [row.key, row.action.split.dueCents]), [['seance', 5000], ['arrival', 6000]]);
});

test('rule 36 — a session re-sold after the arrival is still paid first: a partial payment lands on « Séance », not on the arrival complement', async () => {
  const id = await arrivedOwingBoth();
  const slot = f.db.prepare('SELECT endTime FROM resource_bookings WHERE id = ?').get(id);
  assert.ok(slot);
  f.db.prepare("UPDATE resource_bookings SET endTime = '12:00' WHERE id = ?").run(id);
  const moved = f.visits.repriceSession(f.bookings.rawById(id));
  assert.equal(moved.error, undefined, JSON.stringify(moved));
  const before = await fiche(id);
  const seanceDue = before.ledger.rows.find((row) => row.key === 'seance').remainingCents;
  assert.ok(seanceDue > 0);
  assert.equal((await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(seanceDue - 100), shortfall: { kind: 'due' } } })).code, 200);
  const page = await fiche(id);
  const rowOf = (key) => page.ledger.rows.find((row) => row.key === key);
  assert.deepEqual([rowOf('seance').paidCents, rowOf('arrival').paidCents, rowOf('arrival').remainingCents], [seanceDue - 100, 0, 1000]);
  assert.equal(rowOf('arrival').action.split.dueCents, 100 + 1000);
});
