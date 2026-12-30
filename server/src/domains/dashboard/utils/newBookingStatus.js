/**
 * What a « Nouvelles réservations » stay row brings in, and its one status (specs/planning/dashboard-ical-new-reservations.md
 * rules 18-19). Pure: the stored row and the fiche's headline of it (`storedHeadlineOf`) in.
 */
const { emailAmount } = require('../../../shared/emailMoney');
const { nothingPriced, remainingToPay, comptaCollected, cashCollected } = require('../../pricing/utils/reservationSettlement');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');

const status = (tone, label) => ({ status: { tone, label } });

function newBookingStatus(row, headline) {
  if (nothingPriced(row)) return status('warning', 'Montant à saisir');
  const direct = isDirectChannel(row.platform);
  // « Total perçu »: the second figure of a direct stay when it differs; a platform stay's second figure is the gross.
  const amount = Number((direct && headline.secondary ? headline.secondary.amount : headline.amount) || 0);
  if (amount <= 0) return status('neutral', 'Remboursé');
  const remaining = remainingToPay(row);
  let shown;
  if (remaining <= 0) shown = status('success', 'Payé');
  else if (comptaCollected(row) + cashCollected(row) > 0) shown = status('info', `Reste ${emailAmount(remaining)}`);
  else if (!direct) shown = status('neutral', 'Versement plateforme à venir');
  else shown = status('warning', 'À payer');
  return { amountLabel: emailAmount(amount), ...shown };
}

module.exports = { newBookingStatus };
