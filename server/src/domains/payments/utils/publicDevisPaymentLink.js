/**
 * The link the site's « Payer » gives for a public devis (specs/site/public-online-deposit.md rule 5,
 * specs/site/public-online-payment.md §3), as pieces both callers share: the `/pay` route of the public
 * API and the quote e-mail (specs/emails/site-quote-email.md rules 14-14b). One decision, never two:
 * acompte or single payment, what the prepaid money held for the quote already covers, the link
 * reused or minted.
 *
 *   returnUrlFor(path)               the site's own URL for a same-origin path, or ''
 *   payRefusal(row)                  [code, messageKey, ...args] when the stay can no longer be paid, else null
 *   availabilityRefusal(row)         the availability half of payRefusal (no stay rule)
 *   planFor(row)                     { mode, linkType, prepaidReduction, covered }
 *   planForType(row, linkType)       the same plan for a link type the caller chose
 *   planOfRow(row)                   planFor for a website devis, the fiche's request type for one typed in the app
 *   amountCentsFor(row, plan)        what a link of that plan charges for the saved devis, in cents
 *   retireOtherPublicLink(id, type)  retires an open link of the other public type (the mode flipped)
 *   ensureLink({ row, plan, provider, redirectUrl }) → the stay's link (reused while it has 24 h left)
 */

const db = require('../../../database');
const devis = require('../ports/devis');
const paymentLinksModel = require('../models/paymentLinksModel');
const settingsModel = require('../../settings/models/settingsModel');
const finance = require('../ports/finance');
const { retireOpenLink } = require('./paymentLinkDeactivation');
const { ensurePaymentLink, resolveRequestType } = require('./paymentRequestService');
const { resolvePublicPaymentMode, depositPaymentCents, depositPaymentComponents } = require('./publicPaymentMode');
const { calculateReservationQuote, calculateBaseStayPrice } = require('../../pricing/utils/pricing');
const { checkChangeover } = require('../../pricing/utils/changeover');
const { computeBlockedDates, rangeHasBlockedNight, stayTimesRefused } = require('../../reservations/utils/blockedDates');
const staySeams = require('../../reservations/utils/staySeams');
const publicDevisPaymentLinkModel = require('../models/publicDevisPaymentLinkModel');

// Build the site success URL from the configured site origin + a caller-supplied path. Allowlisted to
// the origin to prevent open redirects; returns '' (no redirect) when unset/invalid.
function returnUrlFor(returnPath) {
  const origin = settingsModel.publicSiteOrigin();
  if (!origin) return '';
  if (returnPath !== undefined && returnPath !== null && typeof returnPath !== 'string') return '';
  const path = (returnPath || '/').trim();
  // Only a same-origin path: must start with a single '/'. Reject protocol-relative ('//host') and full
  // URLs ('https://…') — both are open-redirect vectors.
  if (!path.startsWith('/') || path.startsWith('//')) return '';
  return `${origin}${path}`;
}

/**
 * The stay rule the saved devis breaks today, as `[code, messageKey, ...args]` for `failT`, or null.
 * Same order and wording as the booking request (website-booking publicProjections.stayRuleBreach):
 * the rules may have changed since the request, and nothing is paid yet (fixed at the 2026-10-27
 * audit). An exception the operator grants is the devis mail sent from the fiche (devis-send-by-email rule 10), never
 * the public route.
 */
function stayRuleRefusal(row) {
  const rules = publicDevisPaymentLinkModel.listPricingRulesByPropertyId(db, row.propertyId);
  const base = calculateBaseStayPrice(rules, row.startDate, row.endDate);
  if (base.minNightsBreached) return ['MIN_NIGHTS', 'minNights', Number(base.requiredMinNights || 0)];
  if (base.maxNightsBreached) return ['MAX_NIGHTS', 'maxNights', Number(base.requiredMaxNights || 0)];
  const changeover = checkChangeover(rules, row.startDate, row.endDate);
  if (changeover.breached) {
    return ['CHANGEOVER', 'changeover',
      changeover.arrivalBreached ? changeover.requiredArrivalWeekday : null,
      changeover.departureBreached ? changeover.requiredDepartureWeekday : null];
  }
  return null;
}

// Re-check availability — nothing is paid yet, so a link can still be refused cleanly. The stay rules are apart (devis-send-by-email rule 10).
function availabilityRefusal(row) {
  const blocked = computeBlockedDates(row.propertyId, row.startDate, row.endDate);
  if (rangeHasBlockedNight(row.startDate, row.endDate, blocked)) return ['DATES_UNAVAILABLE', 'datesUnavailable'];
  // Rule 10bis of domain-privatization — the money is never taken over a conflict the plugin would refuse at the conversion.
  if (staySeams.conversionRefusal(row)) return ['DATES_UNAVAILABLE', 'datesUnavailable'];
  // Rule 17 — the devis's own times against the stays booked since (public-api.md rule 24).
  if (stayTimesRefused(row)) return ['STAY_TIMES_UNAVAILABLE', 'stayTimesUnavailable'];
  return null;
}

const payRefusal = (row) => availabilityRefusal(row) || stayRuleRefusal(row);

const fullCents = (id, row) => devis.fullPaymentCents({ database: db, calc: calculateReservationQuote }, id, row);

// Server-decided mode (specs/site/public-online-deposit.md): 'deposit' charges the stored acompte now (solde
// by a later emailed link); 'full' charges the whole stay. The client never chooses.
// SDK 2.33.0 (specs/gift-vouchers/gift-vouchers.md rule 38) — prepaid money held for this quote pays the earliest amounts first:
// the link is for what the mode still asks; `covered` says that is nothing.
function planFor(row) {
  return planWithMode(row, resolvePublicPaymentMode(db, row.propertyId, depositPaymentCents(db, row.id, row)));
}

// The plan of a link type chosen by the caller, not by the property's website payment mode (a devis typed in the app).
function planForType(row, linkType) {
  return planWithMode(row, linkType === 'deposit' ? 'deposit' : 'full');
}

// The plan a link of this devis follows: the website's for a website devis; for one typed in the app, the fiche's request type (acompte when it
// carries one) — but the whole stay when it offers installments: « Payer la totalité » then sits beside « Payer l'acompte » (devis-send-by-email rule 8).
function planOfRow(row) {
  if (row.requestOrigin === 'public') return planFor(row);
  const offersInstallments = Boolean(require('../../pricing/utils/quoteInstallmentDeposit').installmentDepositOf(db, Number(row.id)));
  return planForType(row, offersInstallments ? 'full' : resolveRequestType(row));
}

function planWithMode(row, mode) {
  const depositCents = depositPaymentCents(db, row.id, row);
  let prepaidReduction = 0;
  let covered = false;
  if (finance.heldPrepaidCents(row.id) > 0) {
    const askedCents = mode === 'deposit' ? depositCents : fullCents(row.id, row);
    prepaidReduction = finance.prepaidReductionCents(row.id, askedCents);
    covered = askedCents - prepaidReduction <= 0;
  }
  return { mode, linkType: mode === 'deposit' ? 'deposit' : 'full', prepaidReduction, covered };
}

// If the property's mode flipped between the quote and this pay, retire an open link of the OTHER
// public type so the guest can't pay the stale one and we don't leave a dangling open link.
async function retireOtherPublicLink(id, linkType, provider) {
  const stale = paymentLinksModel.findOpenForReservation(id, linkType === 'deposit' ? 'full' : 'deposit');
  if (stale && stale.url) await retireOpenLink(stale, { paymentLinksModel, provider });
}

// What a link of this plan charges for the saved devis, in cents (the amount ensureLink resolves).
function amountCentsFor(row, plan) {
  const id = Number(row.id);
  return (plan.mode === 'deposit' ? depositPaymentCents(db, id, row) : fullCents(id, row)) - plan.prepaidReduction;
}

// The links the public flow mints (the quote mail's, « Payer »'s): judged by what a link of the plan charges, not by the
// devis's own amounts. A guest-order basket link is its own thing.
const PUBLIC_ORIGINS = ['site-quote-mail', 'public-payment'];
const isPublicLink = (link) => Boolean(link) && PUBLIC_ORIGINS.includes(link.origin) && ['deposit', 'full'].includes(link.type) && !link.basketJson;

// The open public links that « Payer » would no longer mint as they are: the plan's own type at another amount, or the other type.
function mismatchedPublicLinks(row, openLinks) {
  const plan = planOfRow(row);
  const expected = amountCentsFor(row, plan);
  return (openLinks || []).filter((l) => l.status === 'open' && isPublicLink(l)
    && (l.type !== plan.linkType || Number(l.amountCents) !== expected));
}

function ensureLink({ row, plan, provider, redirectUrl }) {
  const id = Number(row.id);
  const { mode, linkType, prepaidReduction } = plan;
  return ensurePaymentLink({
    database: db,
    paymentLinksModel,
    // Amount re-derived from the SAVED devis (never the client). Deposit = stored acompte column;
    // full = tax-inclusive stay total (unless the tax is collected on arrival).
    resolveAmountCents: (_id, _type, r) => amountCentsFor(r, plan),
    // VAT basket so the Qonto/Mollie page shows the real TVA while charging exactly the resolved total
    // (specs/payments/payment-links-vat.md). Deposit is accommodation-only (single taxable line).
    resolveItems: (_id, _type, r) => finance.reducePrepaidComponents(mode === 'deposit'
      ? depositPaymentComponents(db, id, r)
      : devis.fullPaymentComponents({ database: db, calc: calculateReservationQuote }, id, r), prepaidReduction),
    provider,
    redirectUrl: redirectUrl || undefined,
    origin: 'public-payment',
  }, id, linkType);
}

// specs/payments/quote-full-or-installments.md rule 17 — the « Payer l'acompte » link of the quote mail (installment 1 of the offer), reused while it has 24 h left.
function ensureInstallmentDepositLink({ row, provider, redirectUrl }) {
  const quoteDeposit = require('../../pricing/utils/quoteInstallmentDeposit');
  return require('./paymentRequestService').ensureInstallmentDepositLink({
    database: db,
    paymentLinksModel,
    installmentDepositOf: (id) => quoteDeposit.installmentDepositOf(db, id),
    resolveInstallmentDepositItems: (id) => quoteDeposit.installmentDepositComponents(db, id),
    provider,
    redirectUrl: redirectUrl || undefined,
    origin: 'public-payment',
  }, Number(row.id));
}

module.exports = { returnUrlFor, availabilityRefusal, payRefusal, planFor, planForType, planOfRow, amountCentsFor, retireOtherPublicLink, isPublicLink, mismatchedPublicLinks, ensureLink, ensureInstallmentDepositLink };
