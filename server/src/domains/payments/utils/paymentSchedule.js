/**
 * Payment schedule — the single source of truth for a reservation's three dates
 * (specs/payments/payment-schedule-and-cancellation.md §3.1 to §3.3).
 *
 *   acompte  → due when the guest BOOKS: `bookingDate + property.depositDueDays` (default 7),
 *              then FROZEN forever. It records a commitment taken on the booking day, so no
 *              later edit (dates moved, price changed, engine recompute) may push it around.
 *   solde    → due `property.balanceDaysBefore` days before arrival (30), clamped so it can
 *              never fall before the booking date — a stay booked 3 days out owes both at once.
 *              On a PLATFORM booking the solde is the platform's payout, not the guest's money:
 *              it falls `payoutDueDays` (10) AFTER the departure instead
 *              (specs/platforms/platform-payout-due-date.md).
 *   annulation → `balanceDueDate + property.cancelAfterBalanceDueDays` (7). Computed on read,
 *              never stored: it is a consequence of the solde deadline, not a separate promise.
 *
 * Pure (no DB, no clock): every input is injected, so the whole schedule is unit-testable and the
 * pricing engine keeps its "no clock" property — callers pass the booking date they already hold.
 */

const { addDaysToIsoDate } = require('../../devis/utils/devisHelpers');
const { isDirectChannel } = require('../../calendar/utils/platformNameFormat');
const { DEFAULT_PAYOUT_DUE_DAYS, normalizePayoutDueDays } = require('../../finance/utils/platformPayout');
const { bookingDayOf } = require('../../finance/utils/vatRegime');

const isIsoDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

// A stored date may carry a time part: `createdAt` is a UTC timestamp, whose day is the operator's
// calendar day it fell on, as the VAT regime reads it (rule 54) — not its first ten characters.
function toIsoDay(value) {
  if (!value) return null;
  const day = bookingDayOf(value);
  return isIsoDate(day) ? day : null;
}

// An absent value (null / undefined / '') means "no setting", not zero — `Number(null)` is 0, which
// would silently turn a missing column into a same-day deadline. A real 0 stays 0.
const positiveDays = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};

/**
 * Acompte due date (rules 3-6).
 *
 * @param {object}  input
 * @param {string}  input.kind                   'reservation' | 'devis'
 * @param {boolean} input.hasDeposit             false → no acompte to collect (disabled, 0 €, platform)
 * @param {string}  input.bookingDate            YYYY-MM-DD (or a datetime) — when the stay was booked
 * @param {string}  input.validUntil             devis validity date (devis only)
 * @param {string}  input.existingDepositDueDate the stored date, when the reservation already has one
 * @param {number}  input.depositDueDays         property setting, days after booking
 * @param {string}  input.notAfter               the solde deadline: a fresh acompte deadline never
 *                                               falls after it (rule 47)
 * @returns {string|null}
 */
function resolveDepositDueDate({
  kind = 'reservation',
  hasDeposit = true,
  bookingDate = null,
  validUntil = null,
  existingDepositDueDate = null,
  depositDueDays = 7,
  notAfter = null,
} = {}) {
  if (!hasDeposit) return null;
  // A devis promises the dates until its validity date — that IS its acompte deadline (rule 5).
  if (String(kind) === 'devis') return toIsoDay(validUntil);
  // Frozen at creation: once stored, nothing recomputes it (rule 4).
  const existing = toIsoDay(existingDepositDueDate);
  if (existing) return existing;
  const booked = toIsoDay(bookingDate);
  if (!booked) return null;
  const due = addDaysToIsoDate(booked, positiveDays(depositDueDays, 7));
  // Rule 47 — booked 31 to 36 days out, `booking + 7` lands after `arrival − 30`: the acompte would be
  // owed after the solde. It is due on the solde's day instead. Only a fresh date is capped; a stored
  // one stays the promise it was (rule 4).
  const cap = toIsoDay(notAfter);
  return cap && due && cap < due ? cap : due;
}

/**
 * Solde due date.
 *
 * Two regimes, decided by who owes the money:
 *
 *   • **own channel** (`direct`, `Lodgify` — the guest pays US): rules 7-10 —
 *     `startDate − balanceDaysBefore`, never before the booking day.
 *   • **platform** (specs/platforms/platform-payout-due-date.md §3.1 rule 4): `endDate + payoutDueDays`. An OTA
 *     settles AFTER the stay, so a deadline placed before the arrival described nothing real and
 *     could never be chased. The clamp on the booking date does not apply — a payout is by
 *     construction later than the booking.
 *
 * The platform regime is derived from the departure date on every recompute (rule 8), so a stay
 * whose dates move — an iCal drift, an operator edit — keeps a deadline that matches the real
 * departure. Passing no `platform` keeps the own-channel behaviour, so existing callers are unchanged.
 */
function resolveBalanceDueDate({
  hasBalance = true,
  startDate = null,
  endDate = null,
  bookingDate = null,
  balanceDaysBefore = 30,
  platform = null,
  platformPayoutDueDays = DEFAULT_PAYOUT_DUE_DAYS,
  dueOnValidUntil = false,
  validUntil = null,
} = {}) {
  if (!hasBalance) return null;
  if (!isDirectChannel(platform)) {
    const end = toIsoDay(endDate);
    if (!end) return null;
    return addDaysToIsoDate(end, normalizePayoutDueDays(platformPayoutDueDays));
  }
  // specs/payments/deposit-blocks-the-dates.md rule 7 — a direct devis with no acompte owes ONE payment, and a
  // devis promises its dates until its validity date: that date IS the deadline. The derivation below
  // would clamp to the issue day and contradict the « Valable jusqu'au » pill printed on the same page.
  // The caller decides (a devis carrying an OTA name never had an acompte and keeps the derivation).
  if (dueOnValidUntil) {
    const until = toIsoDay(validUntil);
    if (until) return until;
  }
  const start = toIsoDay(startDate);
  if (!start) return null;
  const derived = addDaysToIsoDate(start, -positiveDays(balanceDaysBefore, 30));
  if (!derived) return null;
  const booked = toIsoDay(bookingDate);
  return booked && derived < booked ? booked : derived;
}

/**
 * Is the stay too close for an acompte to mean anything? (specs/payments/deposit-blocks-the-dates.md rule 4)
 *
 * True when the stay starts within the property's solde window counted from the BOOKING day — the
 * case where the solde would fall on (or before) the day the stay was booked, leaving an acompte and
 * a solde due at once. The threshold is INCLUSIVE: a stay booked exactly `balanceDaysBefore` days out
 * is last-minute (specs/payments/online-payments-qonto.md §3.7 edge case).
 *
 * Either date missing → false: with nothing to compare, the historic acompte/solde split stands.
 */
function isLastMinuteStay({ bookingDate = null, startDate = null, balanceDaysBefore = 30 } = {}) {
  const days = daysBetween(bookingDate, startDate);
  if (days === null) return false;
  return days <= positiveDays(balanceDaysBefore, 30);
}

/**
 * D23 — does a quote owe ONE payment, due on its validity date? (specs/payments/deposit-blocks-the-dates.md rule 19)
 *
 * True when the solde deadline `startDate − balanceDaysBefore` falls on or before `validUntil`: an acompte
 * due on the validity date would then be owed after the solde. The last-minute switch (rule 4) seen from
 * the quote's validity date instead of its issue day. Either date missing → false.
 */
function owesSinglePaymentByValidity({ startDate = null, validUntil = null, balanceDaysBefore = 30 } = {}) {
  const start = toIsoDay(startDate);
  const until = toIsoDay(validUntil);
  if (!start || !until) return false;
  const soldeDue = addDaysToIsoDate(start, -positiveDays(balanceDaysBefore, 30));
  return Boolean(soldeDue) && soldeDue <= until;
}

/**
 * Does a devis promise ONE payment, due on its validity date? Its stored acompte is 0 (a direct devis with no
 * acompte, specs/payments/deposit-blocks-the-dates.md rule 7), or its solde falls on or before its validity date (D23,
 * rule 19). The conversion and the converted reservation's later saves keep that promise (rule 22, audit
 * R34-RES-L2). The caller judges the channel: an OTA devis never had an acompte to lose.
 */
function devisPromisesOnePayment({ startDate = null, validUntil = null, balanceDaysBefore = 30, depositAmount = null } = {}) {
  if (!toIsoDay(validUntil)) return false;
  const storedNoAcompte = depositAmount !== null && depositAmount !== undefined && depositAmount !== '' && Number(depositAmount) === 0;
  return storedNoAcompte || owesSinglePaymentByValidity({ startDate, validUntil, balanceDaysBefore });
}

/**
 * Does the devis a reservation was converted from still hold a promise for it? The devis was made on a direct
 * channel (rule 24) and promises one payment (`devisPromisesOnePayment`) on its own dates and validity, judged with
 * the delay of the STAY's logement, the one the engine prices (rule 26 reading R36b L1). The engine's
 * `keepsDevisPromise` and the devis-delete refusal both read this, so they cannot drift apart.
 */
function devisPromiseHeld({ devisPromise = null, balanceDaysBefore = 30 } = {}) {
  if (!devisPromise || !isDirectChannel(devisPromise.platform)) return false;
  return devisPromisesOnePayment({
    startDate: devisPromise.startDate, validUntil: devisPromise.validUntil,
    balanceDaysBefore, depositAmount: devisPromise.depositAmount,
  });
}

/**
 * D23 — the deadline of the single payment a reservation keeps from the devis it was converted from: the
 * devis's validity date, never before the reservation's own booking day (an expired quote converted late).
 */
function devisPromiseDueDate({ validUntil = null, bookingDate = null } = {}) {
  return [toIsoDay(validUntil), toIsoDay(bookingDate)].filter(Boolean).sort().pop() || null;
}

/**
 * Cancellation deadline (rule 11) — the day from which an unpaid solde may cost the stay.
 */
function resolveCancelOn({ balanceDueDate = null, cancelAfterBalanceDueDays = 7 } = {}) {
  const due = toIsoDay(balanceDueDate);
  if (!due) return null;
  return addDaysToIsoDate(due, positiveDays(cancelAfterBalanceDueDays, 7));
}

/** Whole-day difference, `null` when either date is unusable. Negative = `from` is in the future. */
function daysBetween(from, to) {
  const a = toIsoDay(from);
  const b = toIsoDay(to);
  if (!a || !b) return null;
  const ms = new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime();
  return Math.round(ms / 86400000);
}

module.exports = {
  resolveDepositDueDate,
  resolveBalanceDueDate,
  isLastMinuteStay,
  owesSinglePaymentByValidity,
  devisPromisesOnePayment,
  devisPromiseHeld,
  devisPromiseDueDate,
  resolveCancelOn,
  daysBetween,
  toIsoDay,
};
