/**
 * The month's sales journal as the accounting journal provider hands it to the Qonto tool's connector (specs/accounting/accounting-sales-connector.md
 * rules 3, 4, 7, 8): the very stream the CSV writes (`monthEntries`, the Mollie journal included), each entry rendered by the CSV's own
 * `entryToRows` with the operator's account plan, its cells in latin-1 as the CSV writes them. Nothing is recomputed here.
 *
 * `{ refusal, entries }`: `refusal` is the CSV's own (`drinksGuard`: a drink sold with no drinks revenue account), then `entries` is empty;
 * an entry is `{ identity, rows: [{ role, cells }] }`, `cells` the CSV row's tuple and `role` what the line is (`client` for the customer's).
 */

const { csvJournal } = require('./accountingExport');
const accountPlan = require('./accountPlan');
const { monthEntries } = require('./controller');
const { drinksAccountRefusal } = require('./drinksGuard');

const latin1 = (value) => csvJournal.toLatin1Text(value);
const numberOrNull = (value) => (value == null ? null : Number(value));

/** What identifies an entry for the connector (its `pieceRef`, its payments) and the client's two names, latin-1. */
function identityOf(entry) {
  const client = entry.client || {};
  return {
    reservationId: numberOrNull(entry.reservationId),
    kind: entry.kind || null,
    direction: entry.direction || null,
    installmentNumber: entry.installment ? Number(entry.installment.number) : null,
    settlementId: numberOrNull(entry.settlementId),
    // cheque-planned-bank-date rule 11 — a dated cheque is a receipt of its own.
    ...(entry.cheque ? { cheque: true } : {}),
    paymentGroup: Boolean(entry.paymentGroup && !entry.paymentGroup.cash),
    noteId: numberOrNull(entry.noteId),
    refundId: numberOrNull(entry.refundId),
    compensationId: numberOrNull(entry.compensationId),
    insuranceCommissionId: numberOrNull(entry.insuranceCommissionId),
    standaloneKey: entry.standaloneKey || null,
    standaloneRole: entry.standaloneRole || null,
    piece: latin1(entry.piece || ''),
    mollieKind: entry.mollieKind || null,
    settlementReference: entry.settlementReference || '',
    qontoReference: entry.qontoReference || '',
    mollieLedgerKey: entry.ledgerKey || null,
    mollieSaleKey: entry.saleKey || null,
    paidDate: entry.paidDate || null,
    clientAccount: accountPlan.buildClientAccount(client.lastName),
    clientLabel: latin1([String(client.lastName || '').trim().toUpperCase(), String(client.firstName || '').trim()].filter(Boolean).join(' ')),
  };
}

/**
 * @param {object} deps
 * @param {object} deps.model  the accounting model (`accountingModel.create(db)`)
 * @param {() => object} deps.plan  the operator's account plan, read on every call
 */
function createSalesOfMonth({ model, plan }) {
  return function salesOfMonth({ year, month }) {
    const accounts = plan();
    const entries = monthEntries(model, { year, month }, accounts);
    const refusal = drinksAccountRefusal(entries, accounts);
    if (refusal) return { refusal: { status: refusal.status, body: refusal.body }, entries: [] };
    return {
      refusal: null,
      entries: entries.map((entry) => {
        const roles = csvJournal.entryVentilation(entry, accounts).map((line) => line.role);
        return {
          identity: identityOf(entry),
          rows: csvJournal.entryToRows(entry, accounts).map((row, index) => ({
            role: roles[index],
            cells: row.map((cell) => (typeof cell === 'string' ? latin1(cell) : cell)),
          })),
        };
      }),
    };
  };
}

module.exports = { createSalesOfMonth };
