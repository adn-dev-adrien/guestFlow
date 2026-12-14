/**
 * The accounting split of ONE installment, frozen the moment it is collected
 * (specs/payments/direct-installments.md rule 47, specs/accounting/accounting-books-the-money-collected.md rule 14).
 *
 * An installment of a past month is money the accountant may already have imported: its entry must
 * never move. Derived live, it did — the tourist-tax share is a proportion of the whole plan and the
 * revenue a pro rata of the fiche's lines, so a later save (one guest more, a line added) rewrote it.
 * The split is therefore computed once, here, and stored on the installment row (`paidSplit`, JSON):
 *
 *   { taxCents, accommodationCents, optionsCents, resourcesCents }   — they add up to `amountCents`
 *
 * Same rules as the export's stored-money path: the tax share is the plan's proportional share (0 when
 * the tax is collected on arrival), the rest is spread over what is collected before arrival — the
 * accommodation and the non-forced, non-offered lines — pro rata, the accommodation taking the cents.
 */

const { taxShares } = require('./installmentPlan');
const { taxOnArrivalSql } = require('../../pricing/utils/touristTaxFreeze');

const { toCents: cents } = require('../../../shared/money');
const { buildPerLineData, storedMoneyCollected, storedMoneyBuckets } = require('../../reservations/utils/storedMoneySplit');

// What the acompte collected beside the plan already booked, per bucket (contribs when they describe it, else the stored-money
// split the export credited it on, as the cancellation reads it). Zero without a collected acompte.
function collectedDepositCentsByBucket(db, stay, perLine) {
  const deposit = cents(stay.depositAmount);
  const collected = Number(stay.depositPaid || 0) === 1 || Number(stay.depositPaidCash || 0) === 1;
  const none = { accommodation: 0, options: 0, resources: 0 };
  if (!collected || deposit <= 0) return none;
  const sum = (lines) => lines.reduce((total, l) => total + cents(l.acompteContribTtc), 0);
  const contribs = {
    accommodation: cents(stay.accommodationAcompteContribTtc),
    options: sum(perLine.optionLines) + sum(perLine.customOptionLines),
    resources: sum(perLine.resourceLines),
  };
  const described = Math.abs(contribs.accommodation + contribs.options + contribs.resources + cents(stay.touristTaxAcompteContribTtc) - deposit) <= 2;
  if (perLine.hasContribs && stay.accommodationAcompteContribTtc != null && described) return contribs;
  const stored = storedMoneyBuckets(db, stay, { kind: 'deposit', revenueTtc: deposit / 100, vatRate: 0 });
  return { accommodation: cents(stored.accommodation), options: cents(stored.options), resources: cents(stored.resources) };
}

/**
 * What the plan covers per bucket, in cents (specs/payments/direct-installments.md rule 61): the pre-arrival amount of each
 * bucket (the accommodation and the lines not forced to the complement, not offered) less what the collected acompte
 * booked on it. Both an installment and the closed plan's rest (the arrival complement) split their revenue pro rata of it.
 */
function planBaseCents(db, stay) {
  const perLine = buildPerLineData(db, stay);
  const pre = storedMoneyCollected('deposit', stay.finalPrice, perLine);
  const deposit = collectedDepositCentsByBucket(db, stay, perLine);
  const left = (bucket) => Math.max(0, cents(pre[bucket]) - deposit[bucket]);
  return { accommodation: left('accommodation'), options: left('options'), resources: left('resources') };
}

function computeInstallmentPaidSplit(db, installmentId) {
  const installment = db.prepare('SELECT id, reservationId, amountCents FROM reservation_installments WHERE id = ?').get(Number(installmentId));
  if (!installment) return null;
  const stay = db.prepare(`SELECT r.*, ${taxOnArrivalSql(db)} AS taxOnArrival
    FROM reservations r WHERE r.id = ?`).get(installment.reservationId);
  if (!stay) return null;
  const plan = db.prepare('SELECT id, amountCents FROM reservation_installments WHERE reservationId = ? ORDER BY number')
    .all(installment.reservationId);
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 27 — the plan holds the tax without the added guests' share.
  const taxCents = stay.taxOnArrival ? 0 : cents(stay.touristTaxTotal) - cents(stay.touristTaxAddedGuestsAmount);
  const shares = taxShares(taxCents, plan.map((p) => Number(p.amountCents)));
  const index = plan.findIndex((p) => p.id === installment.id);
  const share = shares[index] || 0;
  const revenues = plan.map((p, i) => Math.max(0, Number(p.amountCents) - (shares[i] || 0)));
  const revenueCents = revenues[index];

  const base = planBaseCents(db, stay);
  const baseTotal = base.accommodation + base.options + base.resources;
  // The plan's rounding cents are settled over its rows (a cumulative share, this row taking the difference), so the whole plan books its buckets to the cent.
  const bucketOf = (baseBucket) => {
    if (baseTotal <= 0) return 0;
    const cumulative = (upTo) => Math.round((revenues.slice(0, upTo + 1).reduce((sum, c) => sum + c, 0) * baseBucket) / baseTotal);
    return cumulative(index) - (index > 0 ? cumulative(index - 1) : 0);
  };
  const optionsCents = bucketOf(base.options);
  const resourcesCents = bucketOf(base.resources);
  return {
    taxCents: share,
    accommodationCents: revenueCents - optionsCents - resourcesCents,
    optionsCents,
    resourcesCents,
  };
}

function parsePaidSplit(raw) {
  if (!raw) return null;
  try {
    const split = JSON.parse(raw);
    const keys = ['taxCents', 'accommodationCents', 'optionsCents', 'resourcesCents'];
    return split && keys.every((k) => Number.isInteger(split[k])) ? split : null;
  } catch {
    return null;
  }
}

module.exports = { computeInstallmentPaidSplit, planBaseCents, parsePaidSplit };
