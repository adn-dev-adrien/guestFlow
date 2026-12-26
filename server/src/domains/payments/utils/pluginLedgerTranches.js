/**
 * The bank tranches live plugins add to the payments ledger (specs/payments/mollie-rolling-reserve-and-incoming-payments.md
 * rules 18-19), declared with `ctx.ledgerBankTranches`. A paid row of the ledger gains `bankTranches[]` (the dated
 * lines under it) and the ledger a `schedule` (the one-line recap of the money still to arrive). A provider that
 * throws leaves the ledger as it was and costs a log line: a plugin never fails the fiche.
 *
 * `ctx.ledgerInvoices` (specs/accounting/stay-invoices.md rule 15) adds the Qonto invoice of a paid row the same way: the row gains `invoice`.
 */

const { registry } = require('../../settings/ports/pluginHost');

function decorateLedger(ledger, reservationId, logger = console) {
  if (!ledger || !Array.isArray(ledger.rows) || !reservationId) return ledger;
  const byKey = new Map();
  const invoices = new Map();
  const schedules = [];
  registry.all().forEach((record) => {
    if (record.ledgerInvoices && registry.isLive(record.id)) {
      try {
        Object.entries((record.ledgerInvoices({ reservationId: Number(reservationId) }) || {}).rows || {}).forEach(([key, invoice]) => invoices.set(key, invoice));
      } catch (err) {
        logger.error(`[plugin:${record.id}] ledger invoices failed: ${err.message}`);
      }
    }
    if (!record.ledgerBankTranches || !registry.isLive(record.id)) return;
    try {
      const found = record.ledgerBankTranches({ reservationId: Number(reservationId) });
      if (!found) return;
      Object.entries(found.rows || {}).forEach(([key, tranches]) => {
        if (Array.isArray(tranches) && tranches.length > 0) byKey.set(key, [...(byKey.get(key) || []), ...tranches]);
      });
      if (found.schedule) schedules.push(found.schedule);
    } catch (err) {
      logger.error(`[plugin:${record.id}] ledger bank tranches failed: ${err.message}`);
    }
  });
  if (byKey.size === 0 && schedules.length === 0 && invoices.size === 0) return ledger;
  return {
    ...ledger,
    rows: ledger.rows.map((row) => ({
      ...row,
      ...(byKey.has(row.key) ? { bankTranches: byKey.get(row.key) } : {}),
      ...(invoices.has(row.key) ? { invoice: invoices.get(row.key) } : {}),
    })),
    schedule: schedules[0] || null,
  };
}

/** Rule 16-18 of stay-invoices — `{ [ledgerKey]: invoiceNumber }` of the stay's live invoices (issued, not cancelled), asked of the live plugins' `ctx.ledgerInvoices`; `{}` when none answers. `field: 'days'` gives the Paris day each was issued on instead. */
function ledgerInvoiceNumbers(reservationId, logger = console, field = 'numbers') {
  const numbers = {};
  if (!reservationId) return numbers;
  registry.all().forEach((record) => {
    if (!record.ledgerInvoices || !registry.isLive(record.id)) return;
    try {
      Object.assign(numbers, (record.ledgerInvoices({ reservationId: Number(reservationId) }) || {})[field] || {});
    } catch (err) {
      logger.error(`[plugin:${record.id}] ledger invoice numbers failed: ${err.message}`);
    }
  });
  return numbers;
}

const ledgerInvoiceDays = (reservationId, logger) => ledgerInvoiceNumbers(reservationId, logger, 'days');

module.exports = { decorateLedger, ledgerInvoiceNumbers, ledgerInvoiceDays };
