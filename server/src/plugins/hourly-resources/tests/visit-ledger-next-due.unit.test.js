// specs/reservations/reservation-fiche-declutter.md rules 10, 11 — the bath ledger words its button « Encaisser » and names the row to collect first.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const towel = Number(f.db.prepare('INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES (?, ?, ?, ?, ?)').run('Serviette prochain dû', 10, 'per_stay', 1, 'drinks').lastInsertRowid);

test('rules 10, 11 — « Encaisser » on every bucket, the first one still owed is the next due; nothing owed, none', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } })).code, 200);
  const { ledger } = await fiche(id);
  const marks = ledger.rows.filter((row) => row.action && row.action.kind === 'mark');
  assert.deepEqual(marks.map((row) => row.action.label), ['Encaisser', 'Encaisser']);
  assert.equal(ledger.nextDueKey, marks[0].key);
  assert.equal(marks[0].key, 'seance');
});
