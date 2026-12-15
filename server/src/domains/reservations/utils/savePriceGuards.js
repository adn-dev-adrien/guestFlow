/**
 * What a save of a started stay may do to its price, judged on the stored row and the engine's quote.
 *
 * - `unclaimedRise(stored, quote, { planClaim, openOverpayment })` — the part of a rise of finalPrice + touristTaxTotal that
 *   no unpaid bucket (acompte, solde, arrival complement, end-of-stay complement, and the unpaid installments of a plan:
 *   `planClaim`, euros, what the save's rebalance adds to them) takes on, nor the money already collected beyond the stored
 *   total (`openOverpayment`, euros, the ledger's trop-perçu before the save, net of the free refunds; capped at the rise);
 *   0 when nothing rises (specs/sas/mid-stay-extras-to-end-of-stay-complement.md rule 20, readings of 2026-11-06: audit R26
 *   finding 1, D21 review L3, audit R27-RES-1).
 * - `unlockedPriceRefusal(stored, quote, { storedLines, quoteLines })` — D21: an unlocked fiche keeps its final price and
 *   its tourist tax, except for the drop that offering a line explains to the cent; the refusal `{ error, code }` or null
 *   (specs/settings/settings-rationalization.md rule 35, D21 and its 2026-11-13 reading).
 */
const { formatEuros } = require('./reservationLedger');
const { extraLineKey } = require('../../pricing/utils/midStayExtras');

const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { saleChannel } = require('../../catalogue/utils/saleChannel');
const { platformRemitsTax } = require('../../pricing/utils/touristTaxFreeze');
const flag = (v) => Number(v || 0) === 1;

const UNLOCKED_PRICE_CODE = 'UNLOCKED_PRICE_CHANGED';

function unclaimedRise(stored, quote, { planClaim = 0, openOverpayment = 0 } = {}) {
  const rise = round2(Number(quote.finalPrice || 0) + Number(quote.touristTaxTotal || 0)
    - Number(stored.finalPrice || 0) - Number(stored.touristTaxTotal || 0));
  if (rise <= 0) return 0;
  const open = [
    [!flag(stored.depositPaid) && !flag(stored.depositPaidCash), quote.depositAmount, stored.depositAmount],
    [!flag(stored.balancePaid) && !flag(stored.balancePaidCash), quote.balanceAmount, stored.balanceAmount],
    [!flag(stored.complementPaid) && !flag(stored.complementPaidCash), quote.complementAmount, stored.complementAmount],
    [!flag(stored.endOfStayComplementPaid) && !flag(stored.endOfStayComplementPaidCash),
      quote.endOfStayComplementTotal, stored.endOfStayComplementAmount],
  ];
  const claimed = open.reduce((sum, [unpaid, next, before]) => (unpaid ? sum + Number(next || 0) - Number(before || 0) : sum), 0);
  const overCollected = Math.min(rise, Math.max(0, Number(openOverpayment || 0)));
  return Math.max(0, round2(rise - claimed - Number(planClaim || 0) - overCollected));
}

const isOffered = (line) => Number(line.offered || 0) === 1 || line.offered === true;

// What the lines newly offered by this save used to bill: the stored amount of every key that was billed
// and is now offered. Offering is a gesture the price follows, never a correction of the platform amounts.
function newlyOfferedAmount(storedLines, quoteLines) {
  const offeredNow = new Set((quoteLines || []).filter(isOffered).map(extraLineKey).filter(Boolean));
  return round2((storedLines || [])
    .filter((line) => !isOffered(line) && offeredNow.has(extraLineKey(line)))
    .reduce((sum, line) => sum + Number(line.totalPrice || 0), 0));
}

function dropExplainedByOffer(stored, quote, { storedLines, quoteLines }) {
  const drop = round2(Number(stored.finalPrice || 0) - Number(quote.finalPrice || 0));
  if (drop <= 0 || Number(stored.discountPercent || 0) !== Number(quote.discountPercent || 0)) return false;
  const offered = newlyOfferedAmount(storedLines, quoteLines);
  return offered > 0 && drop === offered;
}

function unlockedPriceRefusal(stored, quote, lines = {}) {
  if (round2(quote.finalPrice) !== round2(stored.finalPrice) && !dropExplainedByOffer(stored, quote, lines)) {
    return { error: `Fiche déverrouillée : le prix final doit rester à ${formatEuros(round2(stored.finalPrice))}.`, code: UNLOCKED_PRICE_CODE };
  }
  if (round2(quote.touristTaxTotal) !== round2(stored.touristTaxTotal)) {
    return { error: `Fiche déverrouillée : la taxe de séjour doit rester à ${formatEuros(round2(stored.touristTaxTotal))}.`, code: UNLOCKED_PRICE_CODE };
  }
  return null;
}

const PLATFORM_SWITCH_CODE = 'PLATFORM_CHANGE_MOVES_PAID_MONEY';
const PLATFORM_SWITCH_MESSAGE = 'Séjour payé : changer la plateforme ne change pas son prix. Corriger le relevé ou les encaissements.';
// A stay that is not a platform sale (direct, Lodgify) has no statement panel to correct: the refusal names no path that does not exist.
const NOT_A_PLATFORM_STAY_MESSAGE = 'Séjour payé hors plateforme : sa plateforme ne se change plus depuis la fiche.';

// The platform KEY is compared, not its channel class: Lodgify may count as « direct » for the books yet is priced differently.
// A stored NULL or blank platform is a direct stay, as the controller's normalisePlatform reads it: saving it as 'direct' is no switch.
const platformKey = (value) => String(value || '').trim().toLowerCase() || 'direct';
const samePlatform = (a, b) => platformKey(a) === platformKey(b);

// Loop r3 prod-data-r3-1 — a platform change on a stay whose money is closed (started, or something collected) is a relabel, never a
// re-pricing: it is refused when the quote would move the price, the tax or the amount of a paid bucket; a money-neutral switch passes.
//
// Who owns the tourist tax is part of that money (loop 2 finance-devis-c5): a platform that remits it itself owes us none of it, any other
// platform or a direct stay leaves it to us. Moving a PAID stay across that line leaves the frozen 0 € (or the platform's part) booked
// under the wrong owner, and a later party change re-prices it into the paid solde — refused with the same code, whatever the quote says today.
function platformSwitchRefusal(stored, quote, nextPlatform, db = null) {
  if (samePlatform(stored.platform, nextPlatform)) return null;
  const taxOwnerChanges = Boolean(db) && platformRemitsTax(db, stored)
    !== platformRemitsTax(db, { platform: nextPlatform, propertyId: stored.propertyId });
  const paid = (field) => flag(stored[`${field}Paid`]) || flag(stored[`${field}PaidCash`]);
  const paidBuckets = [
    [paid('deposit'), quote.depositAmount, stored.depositAmount],
    [paid('balance'), quote.balanceAmount, stored.balanceAmount],
    [paid('complement'), quote.complementAmount, stored.complementAmount],
    [paid('endOfStayComplement'), quote.endOfStayComplementTotal, stored.endOfStayComplementAmount],
  ];
  const moves = round2(quote.finalPrice) !== round2(stored.finalPrice)
    || round2(quote.touristTaxTotal) !== round2(stored.touristTaxTotal)
    || paidBuckets.some(([isPaid, next, was]) => isPaid && round2(next) !== round2(was));
  if (!moves && !taxOwnerChanges) return null;
  return { error: saleChannel(stored.platform).platformSale ? PLATFORM_SWITCH_MESSAGE : NOT_A_PLATFORM_STAY_MESSAGE, code: PLATFORM_SWITCH_CODE };
}

module.exports = { unclaimedRise, unlockedPriceRefusal, platformSwitchRefusal, UNLOCKED_PRICE_CODE, PLATFORM_SWITCH_CODE };
