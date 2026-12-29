/**
 * The « Paiement plateforme » block of an Abritel booking (specs/platforms/abritel-mail-intake.md rules 9-10). Pure.
 *
 * Gross = « Montant de la réservation » (cleaning included), options = the cleaning fee, the box = the tax Abritel remits
 * itself, payout = « Paiement estimé ». The commission is the core's, and must be Abritel's own to the cent.
 */

const sdk = require('../sdk');
const { toCentsStrict: toCents } = sdk.coreModule('money');

function paymentBlock(booking, { platform, platformCommission }) {
  const gross = toCents(booking.total);
  if (booking.items.reduce((sum, i) => sum + toCents(i.amount), 0) !== gross) {
    return { ok: false, error: 'Le détail ne retombe pas sur le montant de la réservation' };
  }
  const commission = platformCommission({
    platform, gross: gross / 100, payout: booking.payout, touristTax: booking.touristTax,
  });
  if (commission == null || toCents(commission) !== toCents(booking.commission) + toCents(booking.transactionFee)) {
    return { ok: false, error: 'La commission ne retombe pas sur celle d’Abritel' };
  }
  return {
    ok: true,
    block: {
      platformGrossAmount: gross / 100,
      platformOptionsAmount: booking.cleaningFee,
      platformTouristTaxAmount: booking.touristTax,
      platformPayoutAmount: booking.payout,
    },
    commission,
  };
}

module.exports = { paymentBlock };
