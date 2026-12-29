/**
 * The bank tranches live plugins add to the payments ledger (specs/payments/mollie-rolling-reserve-and-incoming-payments.md
 * rules 18-19), declared with `ctx.ledgerBankTranches`. A paid row of the ledger gains `bankTranches[]` (the dated
 * lines under it) and the ledger a `schedule` (the one-line recap of the money still to arrive). A provider that
 * throws leaves the ledger as it was and costs a log line: a plugin never fails the fiche.
 *
 * `ctx.ledgerInvoices` (specs/accounting/stay-invoices.md rule 15) adds the Qonto invoice of a paid row the same way: the row gains `invoice`.
 *
 * `ctx.ledgerBankStates` (specs/payments/payment-row-status.md rules 6-12, 15-17) tells what the bank says of a paid row: it turns blue « attendu en banque » (tone `pending`), stays green once
 * reconciled, or goes red on a gap. Only `tone`, `stateLabel` and the new `bank` of a row change — never its figures, its key, its state or its tenders — and only on the stored fiche's read:
 * `buildReservationLedger` itself, which finance, the exports and the reconciliation read, is untouched. The row's source is always named (rule 15): « plusieurs moyens » becomes the tenders' own labels.
 */

const { registry } = require('../../settings/ports/pluginHost');
const { frenchEuros } = require('../../../shared/money');

const COLLECTED = /^(Perçu|Reçu) le \d{2}\/\d{2}(\/\d{4})? · /;
const AWAITED_TONE = Object.freeze({ awaited: 'pending', done: 'done' });

// « CB 50,00 € » → « CB », « Chèque n° 12 reçu le … · 50,00 € » → « Chèque n° 12 »: the tenders' own labels of the settlements filed on a row.
const sourceNamesOf = (row) => [...new Set(((row.split && row.split.settlements) || []).flatMap((s) => s.lines || []).map((line) => {
  const cheque = /^Chèque(?: n° \d+)?/.exec(line.label);
  return cheque ? cheque[0] : line.label.replace(/[\s\u00a0\u202f]+[\d\s\u00a0\u202f.,]+[\s\u00a0\u202f]*€$/, '');
}))];

// Rule 15 — a paid row with no tender recorded still names its source: « moyen non saisi », the session's own words.
const UNNAMED = /^(Perçu|Reçu) le \d{2}\/\d{2}(\/\d{4})?$/;

function nameSources(row) {
  if (['paid', 'paid-group'].includes(row.state) && UNNAMED.test(row.stateLabel || '')) return { ...row, stateLabel: `${row.stateLabel} · moyen non saisi` };
  if (!row.stateLabel || !row.stateLabel.endsWith('plusieurs moyens')) return row;
  const names = sourceNamesOf(row);
  return names.length ? { ...row, stateLabel: `${row.stateLabel.slice(0, -'plusieurs moyens'.length)}${names.join(' + ')}` } : row;
}

// The row of a collected due, told what the bank says of it (rules 6-11). A row the plugin does not name is left as it is.
function withBankState(row, found) {
  if (!found || !['paid', 'paid-group'].includes(row.state)) return row;
  const cheque = /^Chèque/.test(row.stateLabel || '');
  const label = found.label || null;
  if (found.state === 'awaited') return { ...row, tone: AWAITED_TONE.awaited, bank: { state: 'awaited', label }, stateLabel: cheque ? row.stateLabel : `${row.stateLabel} — ${label || 'attendu en banque'}` };
  if (found.state === 'done') {
    const stateLabel = !label || cheque ? row.stateLabel : COLLECTED.test(row.stateLabel) ? `${label} · ${row.stateLabel.replace(COLLECTED, '')}` : `${row.stateLabel} — ${label.toLowerCase()}`;
    return { ...row, tone: AWAITED_TONE.done, bank: { state: 'done', label }, stateLabel };
  }
  if (found.state === 'gap') return { ...row, tone: found.tone === 'warning' ? 'warning' : 'gap', bank: { state: 'gap', label }, stateLabel: label ? `${row.stateLabel} — ${label}` : row.stateLabel };
  return row;
}

// Rule 12 — a ledger all collected but partly awaited by the bank says so on its closing line.
function closingOf(ledger, rows) {
  const awaited = rows.filter((row) => row.tone === 'pending').reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  if (!ledger.closing || ledger.closing.label !== 'Tout est perçu' || awaited <= 0) return ledger.closing;
  return { label: `Tout est perçu · ${frenchEuros(awaited)} attendu en banque`, amount: null, tone: 'pending' };
}

/** `Map(ledgerKey → { state: 'awaited' | 'done' | 'gap', … })`: what the live plugins' bank reading says of the paid rows of a stay. */
function bankStatesOf(reservationId, logger = console) {
  const states = new Map();
  registry.all().forEach((record) => {
    if (!record.ledgerBankStates || !registry.isLive(record.id)) return;
    try {
      Object.entries((record.ledgerBankStates({ reservationId: Number(reservationId) }) || {}).rows || {}).forEach(([key, found]) => states.set(key, found));
    } catch (err) {
      logger.error(`[plugin:${record.id}] ledger bank states failed: ${err.message}`);
    }
  });
  return states;
}

function decorateLedger(ledger, reservationId, logger = console) {
  if (!ledger || !Array.isArray(ledger.rows) || !reservationId) return ledger;
  const byKey = new Map();
  const invoices = new Map();
  const schedules = [];
  const states = bankStatesOf(reservationId, logger);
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
  const rows = ledger.rows.map((row) => withBankState(nameSources(row), states.get(row.key) || (row.state === 'paid-group' ? states.get('group') : null)));
  const changed = rows.some((row, index) => row !== ledger.rows[index]);
  if (byKey.size === 0 && schedules.length === 0 && invoices.size === 0 && !changed) return ledger;
  return {
    ...ledger,
    rows: rows.map((row) => ({
      ...row,
      ...(byKey.has(row.key) ? { bankTranches: byKey.get(row.key) } : {}),
      ...(invoices.has(row.key) ? { invoice: invoices.get(row.key) } : {}),
    })),
    ...(ledger.closing ? { closing: closingOf(ledger, rows) } : {}),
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

/** Rule 9 of payment-row-status — whether a live plugin follows the bank on that day (`ctx.ledgerBankStates`' `watches`); false when none does, so a collected payment is simply green. */
function bankWatchesDay(dayIso, logger = console) {
  return registry.all().some((record) => {
    if (!record.ledgerBankWatches || !registry.isLive(record.id)) return false;
    try {
      return Boolean(record.ledgerBankWatches(String(dayIso).slice(0, 10)));
    } catch (err) {
      logger.error(`[plugin:${record.id}] ledger bank watches failed: ${err.message}`);
      return false;
    }
  });
}

const ledgerInvoiceDays = (reservationId, logger) => ledgerInvoiceNumbers(reservationId, logger, 'days');

module.exports = { decorateLedger, bankStatesOf, bankWatchesDay, ledgerInvoiceNumbers, ledgerInvoiceDays };
