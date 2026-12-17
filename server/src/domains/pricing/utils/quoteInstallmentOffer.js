/**
 * The payment offer of a devis — one payment in full, or 2 to 6 installments (specs/payments/quote-full-or-installments.md rules 5-9, 14; the 3-month threshold is `installmentPlan.MIN_MONTHS_TO_ARRIVAL`).
 *
 * Pure: no DB, no clock — `today` is injected, the amounts travel in euros and are split in cents. The devis model reads the facts and calls
 * `buildPaymentOffer`; the PDF, the quote e-mail and the fiche only print what it answers.
 *
 *   anchor        `A = max(validUntil, today)`: the day the first payment is asked
 *   room          `T = startDate − A`, the days left before the arrival (dates only; offered when A + 3 calendar months ≤ startDate)
 *   offered iff   the setting is on, the channel is direct, the devis is open, the arrival is at least 3 calendar months after the anchor (`installmentPlan.installmentsAllowedFor`) and each part is at least one euro
 *   dates         `A + round(k·T/N)` for k = 0…N−1 (N = 2 to 6, 3 by default)
 *   amounts       the pre-arrival amount split in N whole-euro parts, the last one absorbing the rest (`installmentPlan.splitEuros`)
 */
const { daysBetween } = require('./paymentSchedule');
const { addDaysToIsoDate } = require('./devisHelpers');
const { splitEuros, installmentsAllowedFor, installmentLabel } = require('./installmentPlan');
const { buildReference, installmentSuffix, referenceNumberOf } = require('./transferReference');
const { roundMoney } = require('../../../shared/money');

const COUNT = 3;
const MIN_COUNT = 2;
const MAX_COUNT = 6;

const day = (value) => String(value || '').slice(0, 10);

/** Rule 5 — the day the first payment is asked: the validity date, never before today. */
function anchorOf({ validUntil, today }) {
  const until = day(validUntil);
  const now = day(today);
  if (!until) return now || null;
  return now && now > until ? now : until;
}

/**
 * Rules 5-7 — the installments of a devis, or `null` when it does not offer them.
 * @param {object} p
 * @param {boolean} p.enabled        `app_settings.quoteInstallmentsEnabled`
 * @param {boolean} p.direct         the devis is on a direct channel
 * @param {boolean} p.open           not converted
 * @param {string}  p.startDate      ISO arrival day
 * @param {string}  p.validUntil     ISO validity day
 * @param {string}  p.today          ISO day
 * @param {number}  p.totalAmount    the pre-arrival amount, euros
 * @param {number}  [p.count]        installments offered, `MIN_COUNT`..`MAX_COUNT` (default `COUNT`)
 * @param {string}  p.referenceNumber the number the transfer references carry ('' → no reference)
 * @returns {null | { anchor: string, daysToArrival: number, installments: Array<{ number, label, amount, dueDate, suffix, reference }> }}
 */
function offerInstallments({ enabled, direct, open, startDate, validUntil, today, totalAmount, referenceNumber = '', count = COUNT }) {
  if (!enabled || !direct || !open) return null;
  const anchor = anchorOf({ validUntil, today });
  const span = daysBetween(anchor, day(startDate));
  if (anchor === null || span === null || !installmentsAllowedFor({ anchor, startDate: day(startDate) })) return null;
  const cents = Math.round(Number(totalAmount || 0) * 100);
  const shares = splitEuros(cents, count);
  if (!shares) return null;
  return {
    anchor,
    daysToArrival: span,
    installments: shares.map((share, index) => {
      const number = index + 1;
      const suffix = installmentSuffix(number, count);
      return {
        number,
        label: installmentLabel(number, count),
        amount: share / 100,
        dueDate: addDaysToIsoDate(anchor, Math.round((span * index) / count)),
        suffix,
        reference: referenceNumber ? buildReference(referenceNumber, suffix) : null,
      };
    }),
  };
}

/** specs/payments/quote-installments-switch.md rules 2-3 — the stored switch (`NULL` follows the general setting) and count (`NULL` = 3) of a devis → what the offer uses. */
function resolveQuoteInstallments({ stored = null, storedCount = null, general = false }) {
  const count = Number(storedCount);
  return {
    enabled: stored == null ? Boolean(general) : Number(stored) === 1,
    count: Number.isInteger(count) && count >= MIN_COUNT && count <= MAX_COUNT ? count : COUNT,
  };
}

/** Rules 2-3 — what a devis save stores of the switch (`null` follows the general setting, else 0 / 1) and of the count (`null` = 3). */
const storedSwitchOf = (value) => (value === null || value === undefined || value === '' ? null : (Number(value) === 1 ? 1 : 0));
const storedCountOf = (value) => (value === null || value === undefined || value === '' ? null : Number(value));

/** Rule 3 — the French refusal of a devis save carrying a count outside 2-6 or a switch that is neither null, 0 nor 1; `null` when it is fine. */
function installmentsInputRefusal({ quoteInstallmentsOffered, quoteInstallmentsCount }) {
  const count = storedCountOf(quoteInstallmentsCount);
  if (count !== null && !(Number.isInteger(count) && count >= MIN_COUNT && count <= MAX_COUNT)) {
    return `Le nombre d’échéances doit être compris entre ${MIN_COUNT} et ${MAX_COUNT}.`;
  }
  const on = storedSwitchOf(quoteInstallmentsOffered);
  if (on !== null && ![0, 1].includes(Number(quoteInstallmentsOffered))) return 'Le paiement en plusieurs fois doit être activé ou coupé.';
  return null;
}

/** Rule 4 — the arrival is at least 3 calendar months after the anchor (the switch is greyed otherwise). */
function installmentsEligible({ direct, open, startDate, validUntil, today }) {
  if (!direct || !open) return false;
  const anchor = anchorOf({ validUntil, today });
  return anchor !== null && installmentsAllowedFor({ anchor, startDate: day(startDate) });
}

/**
 * Rules 1-6 — what the « Règlement » block of the devis fiche renders: the switch state, the count, why it is greyed or what it follows.
 * @param {object} p
 * @param {?number} p.stored        `reservations.quoteInstallmentsOffered`
 * @param {boolean} p.general       `app_settings.quoteInstallmentsEnabled`
 * @param {number}  p.count         the count the offer uses
 * @param {boolean} p.open          not converted (a converted devis shows its block read-only, with no note)
 * @param {boolean} p.eligible      `installmentsEligible`
 * @param {boolean} p.changedSinceSent  the saved offer differs from the one last printed or sent
 */
function installmentControl({ stored = null, general = false, count = COUNT, open = true, eligible, changedSinceSent = false }) {
  const followsGeneral = stored == null;
  let note = null;
  if (!open) note = null;
  else if (!eligible) note = 'Arrivée à moins de 3 mois de la validité du devis : paiement intégral seulement.';
  else if (changedSinceSent) note = 'Le client a la version envoyée : renvoyer le devis.';
  else if (followsGeneral) note = general ? 'Suit le réglage général.' : 'Réglage général coupé : à activer ici pour ce devis.';
  return { on: resolveQuoteInstallments({ stored, general }).enabled, followsGeneral, open, eligible, count, minCount: MIN_COUNT, maxCount: MAX_COUNT, changedSinceSent, note };
}

/** Rule 6 — the offer a devis last printed or sent (`quoteOfferSnapshot`) no longer is the saved one: the number of installments moved. */
function offerChangedSinceSent(snapshot, installments) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  return (Array.isArray(snapshot.installments) ? snapshot.installments.length : 0) !== (Array.isArray(installments) ? installments.length : 0);
}

/**
 * Rule 4 + § 4.3 — the whole offer of a devis, as `GET /api/devis/:id` exposes it:
 * `{ full: { amount, dueDate, reference }, installments: null | [...] }`. `full.dueDate` is the anchor (a devis owes its single payment
 * on its validity date, never before today).
 */
function buildPaymentOffer(facts) {
  const { totalAmount, validUntil, today, referenceNumber = '' } = facts;
  const anchor = anchorOf({ validUntil, today });
  const offer = offerInstallments(facts);
  return {
    full: {
      amount: roundMoney(Number(totalAmount || 0)),
      dueDate: anchor,
      reference: referenceNumber ? buildReference(referenceNumber, 'INTEGRAL') : null,
    },
    installments: offer ? offer.installments : null,
  };
}

/**
 * Rule 16 — how many installments a printed plan keeps at the day it is converted. As printed (N) while the printed Acompte date still holds; once it is past
 * the dates are drawn again from the conversion day, and `direct-installments` rule 3 (two installments never share a day, so N need N days before the
 * arrival) decides what fits: at most N, at most the days left, none under two (0: the devis no longer offers the installments).
 */
function countAtConversion({ printedDates, startDate, today }) {
  const printed = (printedDates || []).map(day);
  const now = day(today);
  if (!now || !printed[0] || printed[0] >= now) return printed.length;
  const span = daysBetween(now, day(startDate));
  if (span === null || span < MIN_COUNT) return 0;
  return Math.min(printed.length, span);
}

/**
 * Rule 16 — the due dates of a printed plan at the day it is converted. The amounts stay as printed; when the printed Acompte date is already past, the dates
 * are drawn again from the conversion day with the same rule (anchor today, A + round(k·T/N)) so no installment is born overdue and none shares a day with another.
 * Returns `countAtConversion` ISO dates (the printed ones while they still hold).
 */
function datesAtConversion({ printedDates, startDate, today }) {
  const printed = (printedDates || []).map(day);
  const count = countAtConversion({ printedDates, startDate, today });
  if (printed[0] >= day(today) || count === 0) return printed.slice(0, count);
  const now = day(today);
  const span = daysBetween(now, day(startDate));
  return Array.from({ length: count }, (_, k) => addDaysToIsoDate(now, Math.round((span * k) / count)));
}

/** Rule 16 — the printed amounts folded into `count` installments: the last one takes what the dropped ones asked. */
function amountsAtConversion(printedCents, count) {
  const list = (printedCents || []).slice();
  if (count >= list.length) return list;
  return [...list.slice(0, count - 1), list.slice(count - 1).reduce((sum, c) => sum + c, 0)];
}

/**
 * specs/payments/quote-installments-switch.md rules 2-6 — the devis's whole payment offer (full payment, the N installments, the block's
 * `control`) from its facts: the saved devis and the fiche's live quote of a devis draft both read it here, so the schedule the operator
 * sees while editing is the one the save stores.
 */
function devisPaymentOffer({ general, stored = null, storedCount = null, direct, open, startDate, validUntil, today, totalAmount, devisNumber = null, snapshotJson = null }) {
  const switchOn = stored == null || stored === '' ? null : Number(stored);
  const { enabled, count } = resolveQuoteInstallments({ stored: switchOn, storedCount, general });
  const offer = buildPaymentOffer({
    enabled, count, direct, open, startDate, validUntil, today,
    totalAmount: roundMoney(Number(totalAmount || 0)),
    referenceNumber: referenceNumberOf({ devisNumber }),
  });
  let snapshot = null;
  try { snapshot = snapshotJson ? JSON.parse(snapshotJson) : null; } catch { snapshot = null; }
  const eligible = installmentsEligible({ direct, open, startDate, validUntil, today });
  return {
    ...offer,
    control: installmentControl({ stored: switchOn, general, count, open, eligible, changedSinceSent: open && offerChangedSinceSent(snapshot, offer.installments) }),
  };
}

module.exports = {
  devisPaymentOffer, COUNT, MIN_COUNT, MAX_COUNT, anchorOf, resolveQuoteInstallments, storedSwitchOf, storedCountOf, installmentsInputRefusal, installmentsEligible, installmentControl, offerChangedSinceSent, offerInstallments, buildPaymentOffer, datesAtConversion, countAtConversion, amountsAtConversion,
};
