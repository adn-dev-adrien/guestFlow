/**
 * « Chèques à déposer » (specs/payments/cheque-planned-bank-date.md rule 25) — the home's card: the cheques whose planned date has come and that
 * the bank has not credited.
 *
 *   get → { count, totalCents, items: [{ label, amountCents, receivedDate, plannedBankDate, chequeNumber, opens }] } — GET /api/dashboard/cheques-to-deposit, read by the home card and by « À traiter ».
 */

const db = require('../../../database');
const pendingChequesModel = require('../../finance/models/pendingChequesModel');
const { todayIso } = require('../../../shared/localDate');

function get(req, res) {
  const today = todayIso();
  const items = pendingChequesModel.pending(db)
    .filter((cheque) => cheque.plannedBankDate <= today)
    .map(({
      label, amountCents, receivedDate, plannedBankDate, chequeNumber, opens,
    }) => ({
      label, amountCents, receivedDate, plannedBankDate, chequeNumber, opens,
    }));
  return res.json({
    count: items.length,
    totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
    items,
  });
}

module.exports = { get };
