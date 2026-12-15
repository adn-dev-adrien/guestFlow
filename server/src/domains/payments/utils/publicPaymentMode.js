/**
 * Per-property public payment mode (specs/site/public-online-deposit.md). The SERVER decides — never the
 * client — whether a website guest pays the FULL stay now or an ACOMPTE now with the solde collected
 * later by an emailed link. Effective mode = 'deposit' when the property has `depositEnabled=1`
 * AND the computed deposit is > 0; else 'full'. Since specs/payments/property-deposit-switch.md the second
 * condition can no longer fire on its own — the engine already zeroes the acompte of a disabled
 * property — but it stays as the defensive read for a missing column or an unknown property.
 *
 * The deposit amount charged online is the STORED devis `depositAmount` column (accommodation-based,
 * the tourist tax rides on the solde per specs/tourist-tax/tourist-tax-on-solde.md) — read RAW, NOT via
 * devisModel.findById, which spreads a divergent tax-inclusive deposit over the row (enrichDevis).
 */

const vatRegimeModel = require('../../finance/models/vatRegimeModel');
const { isGeneralDepositOff } = require('../../settings/utils/directPaymentPolicy');
const publicPaymentModeModel = require('../models/publicPaymentModeModel');

// RAW stored deposit amount (cents) for a devis — the amount the guest agreed to on the quote.
function depositPaymentCents(database, devisId, fallbackRow) {
  const row = publicPaymentModeModel.findReservationsById(database, Number(devisId))
    || (fallbackRow ? { depositAmount: fallbackRow.depositAmount } : null);
  return Math.round(Number((row && row.depositAmount) || 0) * 100);
}

// 'deposit' when the property opted in AND there is a positive deposit; else 'full'. Defensive: any
// read failure (e.g. a minimal DB without the column) falls back to 'full' — never breaks the quote.
function resolvePublicPaymentMode(database, propertyId, depositCents) {
  if (Math.round(Number(depositCents || 0)) <= 0) return 'full';
  // specs/payments/quote-full-or-installments.md rule 3 — the general « Acompte » switch OFF: the website charges the whole stay.
  if (isGeneralDepositOff(database)) return 'full';
  try {
    const p = publicPaymentModeModel.findPropertiesById(database, Number(propertyId));
    return modeOf(p && p.depositEnabled, depositCents);
  } catch { return 'full'; }
}

// The decision itself, for a caller that already holds the property row (the e-mail context): one rule, never a copy.
function modeOf(depositEnabled, depositCents) {
  return Math.round(Number(depositCents || 0)) > 0 && Number(depositEnabled) === 1 ? 'deposit' : 'full';
}

// VAT basket components for a public DEPOSIT payment: accommodation-only → a single taxable line at the
// global rate (no tourist-tax line — the tax is on the solde). Sum === depositPaymentCents.
function depositPaymentComponents(database, devisId, fallbackRow) {
  const grossCents = depositPaymentCents(database, devisId, fallbackRow);
  return {
    components: [{ title: 'Acompte séjour', grossCents, taxable: true }],
    vatRatePercent: vatRegimeModel.rateForRow(database, { id: devisId }),
  };
}

// Part of the SDK contract (2.x): the rate of the regime in force today.
const globalVatRate = (database) => vatRegimeModel.rateForRow(database, null);

module.exports = { resolvePublicPaymentMode, modeOf, depositPaymentCents, depositPaymentComponents, globalVatRate };
