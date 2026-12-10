// specs/accounting/accounting-books-the-money-collected.md rule 19 (owner decision D-L2-12, loop 2 round 3 pass 3, 2026-12-10) and
// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 17 — a tax collected that FALLS with no later collection is settled by a dated
// zero-money entry (debit 46710000, credit the stay's revenue, written in the journal, the CSV and the sales JSON like the other kinds); a « Taxe de
// séjour » refund first gives back the over-collection and only the rest frees nights: the journal's tax account and the declaration always agree
// (specs/payments/reservation-refunds.md rule 55, specs/accounting/accountant-accounting-export.md rule 40, specs/tourist-tax/platform-added-guests-tourist-tax.md rule 32).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, C, TODAY, fiche, put, pay, rowOf, entriesOf, register, refund, forced, csv, month, db, cancel, giveAll, net,
} = require('./journalFixture');
const { create: createAccountingModel } = require('../accountingModel');
const { create: createAccountingController } = require('../controller');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const kinds = (id) => entriesOf(id).map((e) => e.kind);
const falls = (id) => db.prepare('SELECT entryDate, amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id).map((r) => ({ ...r }));
const taxLine = (id) => register(id).refundableLines.find((l) => /axe/i.test(l.label));
const nightsLine = (id) => register(id).refundableLines.find((l) => !/axe/i.test(l.label));

// The journal of another month, as the controller answers it.
function csvOf(year, monthNumber) {
  let sent = '';
  const res = { setHeader() {}, status() { return res; }, send(body) { sent = Buffer.from(body).toString('latin1'); return res; } };
  createAccountingController(createAccountingModel(db)).salesCsv({ query: { year, month: monthNumber } }, res);
  return sent;
}

test('R1 — direct, 3 → 2 adults after the paid solde, 2,40 refunded on the tax line, then a forced line collected: journal = declaration = 4,80', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 2.4 }]);
  assert.equal(reportOf(stay.id).us, 4.8, 'the refund gave back the over-collection: no night is freed');
  await put(stay, { customOptions: [forced(50)] });
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 4.8);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(entriesOf(stay.id).every((e) => e.balanced));
});

test('R2 — 3 adults, 300 € of nights and 3,60 € of tax refunded for one night, then 3 → 2 with a forced line collected: journal = declaration = 2,40', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  refund(stay.id, [{ key: nightsLine(stay.id).key, amountTtc: 300 }, { key: taxLine(stay.id).key, amountTtc: 3.6 }]);
  assert.equal(reportOf(stay.id).us, 3.6, 'a whole night of tax is freed');
  await put(stay, { adults: 2, customOptions: [forced(50)] });
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 2.4);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.deepEqual(falls(stay.id), [], 'a complement carries the fall: no zero-money entry');
  assert.ok(entriesOf(stay.id).every((e) => e.balanced));
});

test('R2 bis — the same stay with NO complement: the fall is settled the day of the change', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  refund(stay.id, [{ key: nightsLine(stay.id).key, amountTtc: 300 }, { key: taxLine(stay.id).key, amountTtc: 3.6 }]);
  await put(stay, { adults: 2 });
  assert.equal(taxBooked(stay.id), 2.4);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: 120 }]);
});

test('P2 — reversing platform, no brut, 3 → 2 adults after the solde: a zero-money entry dated today, Σ 46710000 = 4,80 = the declaration', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 3 });
  pay(stay.id, S);
  assert.equal(taxBooked(stay.id), 7.2);
  await put(stay, { adults: 2 });
  assert.equal(taxBooked(stay.id), 4.8);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  const fall = entriesOf(stay.id).find((e) => e.kind === 'taxFall');
  assert.ok(fall, 'the entry exists');
  assert.equal(fall.direction, 'taxFall');
  assert.equal(fall.paidDate, TODAY);
  assert.ok(fall.balanced);
  assert.deepEqual(fall.lines.filter((l) => l.compte === TAX).map((l) => [l.debit, l.credit]), [[2.4, null]]);
  assert.equal(fall.lines.filter((l) => String(l.compte).startsWith('C')).length, 0, 'no money: no client line');
  assert.equal(fall.sumDebits, 2.4);
  assert.equal(fall.sumCredits, 2.4);
});

test('P2b — percentage property, a child added after the solde: 30 → 20,04 settled by a zero-money entry', async () => {
  const stay = fiche(PCT, PLATFORM.reversed, { adults: 2 });
  pay(stay.id, S);
  await put(stay, { children: 1 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 20.04);
  assert.equal(rowOf(stay.id).complementAmount, 0);
  assert.equal(taxBooked(stay.id), 20.04);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: 996 }]);
});

test('P8 — reversing platform with a brut, 3 → 2 adults: settled the same way', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 3, platformGrossAmount: 650 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  assert.equal(taxBooked(stay.id), 4.8);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.equal(kinds(stay.id).filter((k) => k === 'taxFall').length, 1);
});

test('the entry is written once: a save that moves nothing, or the same fall read again, writes no second one', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  await put(stay, { adults: 2, notes: 'again' });
  await put(stay, { adults: 2, notes: 'and again' });
  assert.equal(falls(stay.id).length, 1);
  assert.equal(csv().split('\n').filter((line) => /TAXFALL|46710000/.test(line) && line.includes(`;${TAX};`)).length >= 2, true);
});

test('a tax that rises back undoes the settled fall: Σ 46710000 follows the declaration both ways', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  assert.equal(taxBooked(stay.id), 4.8);
  await put(stay, { adults: 3 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 7.2);
  assert.equal(taxBooked(stay.id), 7.2);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.deepEqual(falls(stay.id).map((f) => f.amountCents), [], 'the same day: the fall and its mirror cancel into no entry (rule 29)');
});

test('a month already exported is byte-identical after the change, and the entry lands in the month of the change', async () => {
  const [year, monthNumber] = TODAY.split('-').map(Number);
  const previous = monthNumber === 1 ? { year: year - 1, month: 12 } : { year, month: monthNumber - 1 };
  const paidOn = `${previous.year}-${String(previous.month).padStart(2, '0')}-15`;
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 3 });
  pay(stay.id, { balancePaid: true, balancePaidDate: paidOn });
  const exported = csvOf(previous.year, previous.month);
  assert.match(exported, /46710000/);
  await put(stay, { adults: 2 });
  assert.equal(csvOf(previous.year, previous.month), exported, 'the month already exported does not move');
  assert.equal(entriesOf(stay.id).filter((e) => e.kind === 'taxFall').length, 1, 'the fall is in the current month');
});

test('the CSV and the sales JSON carry the entry: balanced, with the stay\'s revenue account and no client line', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  const rows = csv().split('\n').filter((line) => line.startsWith(`${new Date(`${TODAY}T12:00:00Z`).getUTCDate()};`));
  assert.ok(rows.length > 0);
  const json = month().entries.find((e) => e.reservationId === stay.id && e.kind === 'taxFall');
  assert.equal(json.direction, 'taxFall');
  assert.equal(json.platform.platform, null);
  assert.equal(json.stayShare, null);
  assert.ok(json.balanced);
  assert.deepEqual(json.lines.map((l) => l.compte).sort(), ['44571100', '46710000', '70600000']);
});

test('a stay whose complement is still to collect is not settled: the complement carries the fall (rule 19, unchanged)', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2 });
  pay(stay.id, S);
  await put(stay, { children: 1 });
  assert.deepEqual(falls(stay.id), []);
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 20.04);
  assert.deepEqual(falls(stay.id), []);
});

test('a settled fall, the stay cancelled and everything given back: every account of the stay is back at 0', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  assert.equal(falls(stay.id).length, 1);
  await cancel(stay.id);
  giveAll(stay.id);
  assert.deepEqual(net(stay.id), {});
});

test('P3 — a remitting platform, no brut, 2 → 3 adults after the solde: the complement books the added 2,40, the platform\'s 4,80 is never ours', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2 });
  pay(stay.id, S);
  await put(stay, { adults: 3 });
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 2.4);
  assert.deepEqual(reportOf(stay.id), { us: 2.4, platform: 4.8 });
  assert.deepEqual(falls(stay.id), []);
});
