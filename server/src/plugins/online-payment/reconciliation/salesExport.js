/**
 * The sales export of the month, contract v1 (specs/accounting/accounting-sales-connector.md rules 7-25).
 * Pure: the journal entries the CSV writes (identity + rows) with what the reader resolved for each, the exact body out.
 *
 * Nothing is recomputed: a line is a row of the CSV, in its order, on its account, for its amount. What this module adds is the
 * FEC's own shape (the `411` collective account with its auxiliary account, integer cents, a stable `pieceRef`) and the refusal to send
 * an entry the Qonto tool would reject (rule 19).
 */

// The positions of the CSV's columns in a row (`CSV_HEADERS` of the core's csvJournal; a test pins them to the header names).
const COLUMN = Object.freeze({ journal: 3, label: 5, account: 6, debit: 7, credit: 8 });
const COLLECTIVE_CLIENT_ACCOUNT = '411';
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PIECE_REF = 24;

/** The code a stay entry carries in its `pieceRef` (rule 22). */
function stayCodeOf(identity) {
  switch (identity.direction) {
    case 'refund': return `AV${identity.refundId == null ? '' : identity.refundId}`;
    case 'discount': return 'REM';
    case 'tip': return 'PB';
    case 'penalty': return 'PEN';
    case 'taxFall': return 'TS';
    default: break;
  }
  switch (identity.kind) {
    case 'deposit': return 'ACPT';
    case 'balance': return 'SOLDE';
    case 'installment': return `ECH${identity.installmentNumber}`;
    case 'complement': return 'COMPL';
    case 'endOfStayComplement': return 'COMPF';
    case 'midStayComplement': return 'COMPM';
    default: return null;
  }
}

/** `261203` from `2026-12-03`: the entry's day, `2612` for the month. */
const yymm = (day) => `${day.slice(2, 4)}${day.slice(5, 7)}`;
const yymmdd = (day) => `${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}`;

/** The key of a document's tip: `standalone:12:2026-11-04:tip:7` → `7`. */
const tipIdOf = (key) => { const found = /:tip:(\d+)$/.exec(String(key || '')); return found ? found[1] : ''; };

/** The reference of the document a sale outside a stay belongs to: its invoice number, else its own code (`VHS<id>`); null when neither is known. */
function documentRefOf(entry) {
  return entry.resolved.invoiceNumber || entry.resolved.documentCode || null;
}

/** Rules 20-23b — the reference of an entry before the ordinal of a repeated one, or null when none can be built. */
function baseRefOf(entry, day) {
  const { identity, resolved } = entry;
  const month = yymm(day);
  if (identity.direction === 'mollie') {
    if (identity.mollieKind === 'link') {
      const doc = resolved.reservationNumber || documentRefOf(entry);
      return doc ? `${doc}-MOLL-${month}` : `MOLL-${month}`;
    }
    const reference = String(identity.settlementReference || String(identity.qontoReference || '').slice(-8) || month);
    if (identity.mollieKind === 'refund') {
      const doc = resolved.reservationNumber || documentRefOf(entry);
      return doc ? `${doc}-MOLR-${month}` : `MOLR-${month}`;
    }
    return `${identity.mollieKind === 'credit' ? 'MOLV' : 'MOLF'}-${reference}`;
  }
  if (identity.direction === 'compensation') return identity.compensationId == null ? null : `IND${identity.compensationId}-${month}`;
  if (identity.direction === 'insuranceCommission') return identity.insuranceCommissionId == null ? null : `COMA${identity.insuranceCommissionId}-${month}`;
  if (identity.direction === 'standalone') {
    const doc = documentRefOf(entry);
    if (!doc) return null;
    const invoiced = Boolean(resolved.invoiceNumber);
    if (identity.standaloneRole === 'refund') return `${doc}-AV-${yymmdd(day)}`;
    if (identity.standaloneRole === 'tip') return `${doc}-PB${tipIdOf(identity.standaloneKey)}`;
    if (!invoiced) return `${doc}-${yymmdd(day)}`;
    return resolved.documentOrdinal > 1 ? `${doc}-${resolved.documentOrdinal}` : doc;
  }
  // shortcut: a stay invoice's ordinal is per month only, so a payment split across a month end repeats the bare number; count over the invoice's history if the tool ever refuses it.
  if (identity.piece) return identity.piece; // a stay payment with a live invoice (stay-invoices rule 16)
  const code = stayCodeOf(identity);
  return resolved.reservationNumber && code ? `${resolved.reservationNumber}-${code}-${month}` : null;
}

/** Rule 9 — a cell of euros to integer cents, or null when it is not an exact number of cents. */
function centsOf(euros) {
  const value = Number(euros === '' || euros == null ? 0 : euros);
  const cents = Math.round(value * 100);
  return Number.isFinite(value) && Math.abs(value * 100 - cents) < 1e-6 ? cents : null;
}

/** Rule 8-9 — one CSV row as a contract line, or null when it cannot be one. */
function lineOf({ role, cells }) {
  const account = String(cells[COLUMN.account] == null ? '' : cells[COLUMN.account]).trim();
  let debitCents = centsOf(cells[COLUMN.debit]);
  let creditCents = centsOf(cells[COLUMN.credit]);
  if (!account || debitCents === null || creditCents === null) return null;
  if (debitCents < 0) { creditCents += -debitCents; debitCents = 0; }
  if (creditCents < 0) { debitCents += -creditCents; creditCents = 0; }
  const isClient = role === 'client';
  return { account: isClient ? COLLECTIVE_CLIENT_ACCOUNT : account, aux: isClient ? account : null, debitCents, creditCents };
}

/**
 * @param {object} input
 * @param {string} input.month `YYYY-MM`
 * @param {Array<{ identity: object, rows: Array<{ role: string, cells: any[] }>, resolved: object }>} input.entries
 *   the journal's entries in the CSV's order, with what the reader resolved: `{ reservationId, reservationNumber, paymentIds, ledgerKey, invoiceNumber, documentCode, documentOrdinal }`
 * @param {(message: string) => void} [input.log] told of every entry left out (rule 19)
 */
function buildSalesExport({ month, entries, log = () => {} }) {
  const built = [];
  const seen = new Map();
  entries.forEach((entry) => {
    const { identity, rows, resolved } = entry;
    const date = identity.paidDate;
    const leave = (why) => { log(`[sales-connector] entry left out (${why}): ${identity.direction || identity.kind} ${identity.standaloneKey || identity.reservationId || ''} ${date || ''}`); };
    if (!ISO_DAY.test(String(date || '')) || String(date).slice(0, 7) !== month) return leave('date');
    const lines = rows.map(lineOf);
    if (rows.length === 0 || lines.some((line) => line === null)) return leave('line');
    const debit = lines.reduce((sum, line) => sum + line.debitCents, 0);
    const credit = lines.reduce((sum, line) => sum + line.creditCents, 0);
    if (debit !== credit) return leave('unbalanced');
    const raw = baseRefOf(entry, date);
    // Rule 24 — no space and no semicolon in a reference (a stored number or a Mollie reference may hold one).
    // A dated cheque is booked apart, possibly months later: its own suffix keeps it from repeating its payment's reference.
    const base = raw && `${raw.replace(/[\s;]+/g, '')}${identity.cheque ? '-CH' : ''}`;
    if (!base) return leave('pieceRef');
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    const pieceRef = count > 1 ? `${base}-${count}` : base;
    if (pieceRef.length > MAX_PIECE_REF || /[^\x00-\xff]/.test(pieceRef)) return leave('pieceRef length or characters');
    const label = String(rows[0].cells[COLUMN.label] == null ? '' : rows[0].cells[COLUMN.label]).trim();
    built.push({
      journal: String(rows[0].cells[COLUMN.journal] == null ? '' : rows[0].cells[COLUMN.journal]),
      pieceRef,
      date,
      label,
      client: { account: identity.clientAccount, label: identity.clientLabel || label },
      reservationId: resolved.reservationId == null ? null : resolved.reservationId,
      reservationNumber: resolved.reservationNumber || null,
      paymentIds: resolved.paymentIds || [],
      ledgerKey: resolved.ledgerKey || null,
      lines,
      invoice: resolved.invoiceNumber && (identity.direction === 'standalone' || identity.piece || (identity.direction === 'mollie' && identity.mollieKind === 'link'))
        ? { number: resolved.invoiceNumber, hasPdf: false } : null,
    });
    return undefined;
  });
  return { version: 1, month, entries: built };
}

module.exports = { buildSalesExport, COLUMN };
