// specs/accounting/accounting-books-the-money-collected.md rule 22 (loop 2 round 4, 2026-12-10: tourist-tax-e2; completes rules 13 and 21) and
// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 7 — a tourist tax that rises AFTER the arrival complement was collected is claimed at check-out on the line
// « Ajouté après l'encaissement du complément d'arrivée ». The end-of-stay entry splits that line by bucket: its tax part is booked on 46710000, the supplement of the guests
// added on the accommodation (70600000), never the whole on the prestations. Nothing is booked twice: the settlement of a risen tax leaves to this entry what it carries,
// and Σ 46710000 = the tax the report declares.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, C, fiche, put, pay, rowOf, entriesOf, db, forced, storedEndOfStayPaid,
} = require('./journalFixture');

const TAX = '46710000';
const ACCOMMODATION = '70600000';
const PRESTATION = '70600010';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const balanced = (id) => entriesOf(id).every((e) => e.balanced);
const falls = (id) => db.prepare('SELECT amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id).map((r) => r.amountCents);
const credit = (entry, account) => r2(entry.lines.filter((l) => l.compte === account).reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0));
const eosEntry = (id) => entriesOf(id).find((e) => e.kind === 'endOfStayComplement');

async function collectedThenChanged({ property, platform = 'direct', party = {}, change, extra = {} }) {
  const stay = fiche(property, platform, { adults: 2, ...party, ...extra });
  pay(stay.id, S);
  if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
  await put(stay, change);
  return stay;
}

test('e2 — direct per person, forced « Ménage » 50 collected, 2 → 3 adults: the end-of-stay entry books 2,40 of tax and the supplement on the accommodation', async () => {
  const stay = await collectedThenChanged({ property: NO_ACOMPTE, extra: { customOptions: [forced(50, 'Ménage')] }, change: { adults: 3 } });
  assert.equal(rowOf(stay.id).endOfStayComplementAmount, 42.4);
  assert.deepEqual(falls(stay.id), [], 'the end-of-stay complement still to collect carries the rise: no zero-money entry');
  storedEndOfStayPaid(stay.id);
  const eos = eosEntry(stay.id);
  assert.equal(credit(eos, TAX), 2.4, 'the tax part on the tax account');
  assert.equal(credit(eos, ACCOMMODATION) + credit(eos, '44571100') > 30, true, 'the supplement of the added adult is revenue of the accommodation');
  assert.equal(credit(eos, PRESTATION), 0, 'nothing on the prestations account');
  assert.equal(taxBooked(stay.id), 7.2);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
  assert.deepEqual(falls(stay.id), []);
});

test('e2 — owner-mode platform (the tax collected at arrival), 2 → 3 adults after the complement: same split, Σ 46710000 = 7,20', async () => {
  const stay = await collectedThenChanged({ property: NO_ACOMPTE, platform: PLATFORM.owner, extra: { platformGrossAmount: 650 }, change: { adults: 3 } });
  storedEndOfStayPaid(stay.id);
  const eos = eosEntry(stay.id);
  assert.equal(credit(eos, TAX), 2.4);
  assert.equal(credit(eos, PRESTATION), 0);
  assert.equal(taxBooked(stay.id), 7.2);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
});

test('e2 — owner percentage 2a+1c → 2a after the complement: the end-of-stay sum is pure tax, all on 46710000', async () => {
  const stay = await collectedThenChanged({ property: PCT, platform: PLATFORM.owner, party: { children: 1 }, extra: { platformGrossAmount: 650 }, change: { children: 0 } });
  assert.equal(r2(rowOf(stay.id).endOfStayComplementAmount), 12.2);
  storedEndOfStayPaid(stay.id);
  const eos = eosEntry(stay.id);
  assert.equal(credit(eos, TAX), 12.2);
  assert.equal(credit(eos, PRESTATION), 0);
  assert.equal(taxBooked(stay.id), 32.52);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
});

test('e2 — an end-of-stay complement with no excess line (a mid-stay sale) books no tax: unchanged', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  db.prepare("UPDATE reservations SET endOfStayComplementAmount = 25, endOfStayComplementDetail = ? WHERE id = ?")
    .run(JSON.stringify([{ label: 'Ménage', qty: 1, unitPrice: 25, amount: 25, source: 'sas', key: 'custom:menage' }]), stay.id);
  storedEndOfStayPaid(stay.id);
  const eos = eosEntry(stay.id);
  assert.equal(credit(eos, TAX), 0);
  assert.equal(credit(eos, PRESTATION) + credit(eos, '44571100'), 25);
});
