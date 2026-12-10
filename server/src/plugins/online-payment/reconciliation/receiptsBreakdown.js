/**
 * What a bank allocation paid, read from the accounting journal (specs/accounting/accounting-receipts-connector.md rules 20-21).
 * Pure: neutral role lines in (`{ role, side, amountCents, vatRate?, vatCents? }`, the journal's own), a breakdown out.
 *
 * Never an invented figure: the breakdown is published only when its sum equals the allocation to the cent and every line of
 * the entry maps to a known kind; anything else answers `[]`.
 */

const LODGING_CLASSES = new Set(['accommodation']);
const SERVICE_CLASSES = new Set(['options', 'customOptions', 'resources', 'activities', 'catering', 'drinks']);
// Roles an entry may carry that net to zero by themselves (the self-assessed VAT of an EU commission).
const NEUTRAL_ROLES = new Set(['commissionVatSelf', 'commissionVatDue']);

const KIND_OF_LEDGER = { deposit: 'deposit', balance: 'balance', complement: 'complement', endOfStayComplement: 'endOfStayComplement' };
const INSTALLMENT_KEY = /^installment-(\d+)$/;

/**
 * The one journal entry of a payment, or null: the stay's receipt (same reservation, same ledger row) or the sale's own document entry.
 * Several candidates (a split settlement scaled an entry, a stay paid in pieces) are ambiguous: no entry.
 * @param {object[]} entries  `[{ reservationId, kind, direction, installmentNumber, standaloneKey, lines }]`
 * @param {{ reservationId?: number, baseKey?: string, saleKey?: string }} target
 */
function entryOf(entries, target) {
  let found;
  if (target.saleKey) {
    found = entries.filter((e) => e.direction === 'standalone' && e.kind === 'standalone' && e.standaloneKey === target.saleKey);
  } else {
    const installment = INSTALLMENT_KEY.exec(String(target.baseKey));
    const kind = installment ? 'installment' : KIND_OF_LEDGER[target.baseKey];
    if (!kind) return null;
    found = entries.filter((e) => Number(e.reservationId) === Number(target.reservationId) && e.kind === kind
      && (e.direction == null || e.direction === 'sale') && (!installment || Number(e.installmentNumber) === Number(installment[1])));
  }
  return found.length === 1 ? found[0] : null;
}

const sum = (list) => list.reduce((total, n) => total + n, 0);

/**
 * @param {object[]} lines        the role lines of the entry
 * @param {number} amountCents    the allocation's amount
 * @param {string} commissionLabel e.g. `Commission Booking`
 * @param {boolean} standalone    a sale outside a stay: every revenue line is a service
 */
function breakdownOf({ lines, amountCents, commissionLabel, standalone = false }) {
  if (!Array.isArray(lines) || lines.length === 0) return [];
  const customers = lines.filter((l) => l.role === 'customer');
  if (customers.length !== 1 || customers[0].side !== 'debit') return [];

  const revenue = [];
  const vatByRate = new Map();
  let touristTax = 0;
  let commission = 0;
  for (const line of lines) {
    const cents = Number(line.amountCents);
    if (!Number.isFinite(cents)) return [];
    if (line.role === 'customer' || NEUTRAL_ROLES.has(line.role)) continue;
    if (line.role.startsWith('revenue:')) {
      const name = line.role.slice('revenue:'.length);
      const kind = LODGING_CLASSES.has(name) ? 'lodging' : (standalone || SERVICE_CLASSES.has(name) ? 'services' : null);
      if (!kind || line.side !== 'credit') return [];
      revenue.push({ kind, rate: Number(line.vatRate) || 0, cents, vatCents: Number(line.vatCents) || 0 });
    } else if (line.role.startsWith('vat:')) {
      if (line.side !== 'credit') return [];
      const rate = Number(line.vatRate) || 0;
      vatByRate.set(rate, (vatByRate.get(rate) || 0) + cents);
    } else if (line.role === 'touristTax') {
      touristTax += line.side === 'credit' ? cents : -cents;
    } else if (line.role === 'commission' || line.role === 'commissionVat') {
      if (line.side !== 'debit') return [];
      commission += cents;
    } else {
      return [];
    }
  }

  const totals = { lodging: 0, services: 0 };
  revenue.forEach((r) => { totals[r.kind] += r.cents; });
  for (const [rate, vat] of vatByRate) {
    const same = revenue.filter((r) => r.rate === rate);
    if (same.length === 0) return [];
    // Each revenue line brings its own VAT; the cent residue the journal absorbed on its VAT line goes to the last line of that rate.
    const own = sum(same.map((r) => r.vatCents));
    same.forEach((r) => { totals[r.kind] += r.vatCents; });
    totals[same[same.length - 1].kind] += vat - own;
  }
  if (revenue.some((r) => r.vatCents > 0 && !vatByRate.has(r.rate))) return [];

  const out = [
    { kind: 'lodging', label: 'Hébergement', amountCents: totals.lodging },
    { kind: 'services', label: 'Prestations', amountCents: totals.services },
    { kind: 'tourist_tax', label: 'Taxe de séjour', amountCents: touristTax },
    { kind: 'commission', label: commissionLabel, amountCents: -commission },
  ].filter((part) => part.amountCents !== 0);
  return sum(out.map((part) => part.amountCents)) === Number(amountCents) ? out : [];
}

module.exports = { breakdownOf, entryOf };
