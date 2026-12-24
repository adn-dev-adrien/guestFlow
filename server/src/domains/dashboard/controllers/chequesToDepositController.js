/**
 * « Chèques à déposer » (specs/payments/cheque-planned-bank-date.md rule 25) — the home's card: the cheques whose planned date has come and that
 * the bank has not credited.
 *
 *   get → { count, totalCents, items: [{ label, amountCents, receivedDate, plannedBankDate, opens }] } — read by the home's attention, no route of its own.
 */

const db = require('../../../database');
const pendingChequesModel = require('../../finance/models/pendingChequesModel');
const { todayIso } = require('../../../shared/localDate');

function get(req, res) {
  const today = todayIso();
  const items = pendingChequesModel.pending(db)
    .filter((cheque) => cheque.plannedBankDate <= today)
    .map(({
      label, amountCents, receivedDate, plannedBankDate, opens,
    }) => ({
      label, amountCents, receivedDate, plannedBankDate, opens,
    }));
  return res.json({
    count: items.length,
    totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
    items,
  });
}

module.exports = { get };
