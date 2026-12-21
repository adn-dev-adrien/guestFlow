/**
 * The direct-stay payment policy of the establishment (specs/payments/quote-full-or-installments.md rules 1-4): the general « Acompte » switch
 * and the three-installment offer on a devis, both on `app_settings`. One reader, so the engine's settings layer, the devis read, the public
 * payment mode and the e-mail context agree on what « general acompte off » means.
 *
 * A schema without the column (a minimal test database) counts as « acompte on », like the engine's own default: only a stored 0 switches it off.
 */

const directPaymentPolicyModel = require('../models/directPaymentPolicyModel');
function readFlag(db, column) {
  try {
    const row = directPaymentPolicyModel.findAppSettingsById(db, column);
    return row ? row.value : undefined;
  } catch { return undefined; }
}

/** A deposit switch (the general one, a property's) that is stored and not 1 is OFF; an absent one counts as on. */
function isDepositFlagOff(value) {
  return value !== undefined && value !== null && Number(value) !== 1;
}

/** True when the establishment's general « Acompte » switch is stored OFF. */
function isGeneralDepositOff(db) {
  return isDepositFlagOff(readFlag(db, 'directDepositEnabled'));
}

/** True when a devis may offer the three-installment choice (the setting is stored ON). */
function areQuoteInstallmentsEnabled(db) {
  return Number(readFlag(db, 'quoteInstallmentsEnabled')) === 1;
}

module.exports = { isDepositFlagOff, isGeneralDepositOff, areQuoteInstallmentsEnabled };
