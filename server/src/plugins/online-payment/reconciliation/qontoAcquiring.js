/**
 * Payment links acquired by Qonto itself (specs/accounting/qonto-online-payouts.md rules 1 and 6): paid on or after
 * `QONTO_ACQUIRING_SINCE`, a link is credited whole the next morning as « Paiements en ligne », with no Mollie split.
 * Pure: the one place every other module asks.
 */

const { day } = require('./dates');

const QONTO_ACQUIRING_SINCE = '2026-10-27';
let since = QONTO_ACQUIRING_SINCE;
const ONLINE_PAYOUT_OPERATION = 'card_acquirer_online_payout';
const ONLINE_BATCH_REFERENCE = /paiements?-en-ligne-(\d{2})-(\d{2})-(\d{4})/i;

/** Rule 1 — a paid link whose Paris payment day is on or after the constant. */
function isQontoAcquired(link) {
  const paid = link ? day(link.paidAt) : null;
  return Boolean(paid) && paid >= since;
}

/** Rule 6 — the day of the « Paiements en ligne » batch a credit is, or null when it is not one. */
function onlineBatchDayOf(tx) {
  const m = ONLINE_BATCH_REFERENCE.exec(String(tx.reference || ''));
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return String(tx.operationType || '') === ONLINE_PAYOUT_OPERATION ? day(tx.settledAt) : null;
}

/**
 * Test seam: the suites of the Mollie-acquired era pay their links on the real day, which the constant now makes Qonto's. They move the day forward;
 * the returned function puts the constant back. Never called by production code.
 */
function setAcquiringSinceForTests(newSince) {
  since = newSince;
  return () => { since = QONTO_ACQUIRING_SINCE; };
}

module.exports = { QONTO_ACQUIRING_SINCE, isQontoAcquired, onlineBatchDayOf, setAcquiringSinceForTests };
