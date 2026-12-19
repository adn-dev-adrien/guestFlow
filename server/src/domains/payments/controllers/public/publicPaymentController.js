/**
 * Public online full-payment controller (specs/site/public-online-payment.md §3). Two server-to-server
 * routes (the WordPress proxy calls them with the public API key):
 *   - `pay`    : create/reuse the FULL (or deposit) link for a public devis (availability re-checked,
 *                engine amount, return URL allowlisted) → { paymentUrl, amountCents }.
 *   - `status` : on-demand poll of the devis's link → pending | paid | confirmed | conflict | cancelled |
 *                expired (+ recap).
 *
 * Confirmation itself (convert devis → block dates → confirmation email) is the shared `processPaidLink`
 * effect, driven primarily by the provider's webhook and reconciled here on demand. The link comes from
 * the active payment provider (specs/plugins/plugins-phase-3a-online-payment.md rule 4); the answers are the
 * WordPress contract and do not change — `QONTO_API_ERROR` included, through `provider.errorCode`.
 */

const db = require('../../../../database');
const paymentLinksModel = require('../../models/paymentLinksModel');
const paymentProviders = require('../../utils/paymentProviders');
const { processPaidLink, retryPendingCancellations } = require('../../utils/paymentPollRunner');
const finance = require('../../ports/finance');
const devis = require('../../ports/devis');
const { paidDayOf } = require('../../../reservations/utils/stayPaymentRecorder');
const { closedDatesRefusal } = require('../../../reservations/utils/closedStayDates');
const { datesTakenRefusal } = require('../../../reservations/utils/datesTaken');
const { buildPaymentEffectDeps } = require('../../utils/paymentEffectDeps');
const { resolvePublicPaymentMode, depositPaymentCents } = require('../../utils/publicPaymentMode');
const {
  returnUrlFor, payRefusal, planFor, retireOtherPublicLink, ensureLink,
} = require('../../utils/publicDevisPaymentLink');
const { tokensMatch } = require('../../../../shared/publicDevisToken');
const { ok, fail, failT } = require('../../../catalogue/utils/publicHttp');
const { roundMoneyFixed } = require('../../../../shared/money');
const publicPaymentControllerModel = require('../../models/publicPaymentControllerModel');

// Load a devis eligible for the public payment flow, gated on the per-devis capability token, or an
// error tag. A bad id or a wrong/missing token is indistinguishable from "not found" so the sequential
// row id can't be enumerated (specs/site/public-online-payment.md §7).
function loadPublicDevis(id, token) {
  if (!Number.isInteger(id) || id <= 0) return { error: 'not_found' };
  const row = publicPaymentControllerModel.findReservationsById(db, id);
  if (!row || row.kind !== 'devis' || row.requestOrigin !== 'public') return { error: 'not_found' };
  if (!tokensMatch(row.publicToken, token)) return { error: 'not_found' };
  if (row.convertedReservationId) return { error: 'already_converted', row };
  return { row };
}

// Without a provider plugin the routes answer the envelope they answered while online payment was off
// (rule 5). A provider that is live but not connected still answers, and fails like it always did.
function requireProvider(req, res, next) {
  const provider = paymentProviders.declared();
  if (provider) return next();
  return res.status(404).json({ error: 'PLUGIN_INACTIVE', plugin: 'online-payment' });
}

// specs/payments/payment-link-lifecycle.md rule 54 — GuestFlow's own refusals on the link path are operator sentences:
// the visitor reads them in the site's language. A link paid meanwhile means the booking is (being) confirmed.
const VISITOR_REFUSALS = {
  LINK_ALREADY_PAID: [409, 'ALREADY_CONFIRMED', 'alreadyConfirmed'],
  PROVIDER_UNREACHABLE: [502, 'PROVIDER_UNREACHABLE', 'paymentProviderError'],
  // Rule 56 — a payment received on a link withdrawn by hand waits for the operator.
  UNSETTLED_WITHDRAWN_PAYMENT: [409, 'PAYMENT_UNDER_REVIEW', 'paymentUnderReview'],
  // Rules 11, 55 (reading of 2026-11-01, audit R11 L-1) — nights taken or closed while the provider answered: the
  // code and sentence the pre-check gives for both, which the site already knows.
  DATES_UNAVAILABLE: [409, 'DATES_UNAVAILABLE', 'datesUnavailable'],
  CLOSED_DATES: [409, 'DATES_UNAVAILABLE', 'datesUnavailable'],
};

function visitorRefusal(res, req, err) {
  const mapped = err && VISITOR_REFUSALS[err.error];
  return mapped ? failT(res, req, ...mapped) : null;
}

async function pay(req, res) {
  const id = Number(req.params.id);
  const provider = paymentProviders.declared();
  const token = req.body && req.body.token;
  let { row, error } = loadPublicDevis(id, token);
  if (error === 'not_found') return failT(res, req, 404, 'DEVIS_NOT_FOUND', 'devisNotFound');
  if (error === 'already_converted') return failT(res, req, 409, 'ALREADY_CONFIRMED', 'alreadyConfirmed');
  // Unpaid-quote spec rule 4 — a promo code given back and exhausted since: « Payer » asks the price without its discount.
  if (devis.settleGonePromo(id)) ({ row, error } = loadPublicDevis(id, token));

  const refusal = payRefusal(row);
  if (refusal) {
    const [code, key, ...args] = refusal;
    return failT(res, req, 409, code, key, undefined, ...args);
  }

  const plan = planFor(row);
  const { mode, linkType, prepaidReduction } = plan;
  // SDK 2.33.0 (specs/gift-vouchers/gift-vouchers.md rule 38) — when the prepaid money held for this quote covers what the mode
  // asks, the quote is confirmed at once, with no link.
  if (plan.covered) {
    // The guards a link mint applies (closed nights, nights a stay holds): nothing is minted here, so they are judged here.
    const refused = closedDatesRefusal(db, id) || datesTakenRefusal(db, id);
    if (refused) return visitorRefusal(res, req, refused) || res.status(refused.httpStatus || 409).json({ error: refused.error, message: refused.message });
    const confirmed = await finance.confirmPrepaidWithoutLink({
      database: db, devisId: id, mode, paidDate: paidDayOf(new Date().toISOString()),
    });
    if (!confirmed.ok) return failT(res, req, 409, 'BOOKING_REQUEST_FAILED', 'quoteRefused', [{ field: 'devis', issue: String(confirmed.error || '') }]);
    return ok(res, { paymentUrl: null, amountCents: 0, currency: 'EUR', status: 'paid', paymentMode: mode, confirmed: true });
  }

  try {
    await retireOtherPublicLink(id, linkType, provider);
  } catch (stale) {
    return visitorRefusal(res, req, stale) || res.status(stale.httpStatus || 409).json({ error: stale.error, message: stale.message });
  }

  try {
    const link = await ensureLink({ row, plan, provider, redirectUrl: returnUrlFor(req.body && req.body.returnPath) });
    return ok(res, { paymentUrl: link.url, amountCents: link.amountCents, currency: 'EUR', status: link.status, paymentMode: mode });
  } catch (err) {
    // The provider's own wording is passed through untranslated — it is a diagnostic string, not a
    // sentence we wrote. Only OUR fallback follows the visitor's language.
    const mapped = visitorRefusal(res, req, err);
    if (mapped) return mapped;
    if (err && err.httpStatus) {
      return err.message
        ? fail(res, err.httpStatus, err.error || 'PAYMENT_LINK_FAILED', err.message)
        : failT(res, req, err.httpStatus, err.error || 'PAYMENT_LINK_FAILED', 'paymentProviderError');
    }
    return failT(res, req, 502, provider.errorCode, 'paymentProviderError');
  }
}

// Minimal, non-PII recap of a confirmed booking. When only the acompte was collected online (deposit
// mode: balancePaid=0 with a positive balance), a `payment` block surfaces the balance still due so the
// success page can show « Acompte payé — solde à régler jusqu'au … ».
function recap(reservationRow) {
  const propertyName = (publicPaymentControllerModel.findPropertiesById(db, reservationRow.propertyId) || {}).name || '';
  const finalPrice = Number(reservationRow.finalPrice || 0);
  const out = {
    reservationId: reservationRow.id,
    propertyName,
    startDate: reservationRow.startDate,
    endDate: reservationRow.endDate,
    finalPrice,
    // Tax-inclusive stay total — matches what the guest was charged online (the site displays this).
    totalStayPrice: roundMoneyFixed(finalPrice + Number(reservationRow.touristTaxTotal || 0)),
  };
  const balanceAmount = Number(reservationRow.balanceAmount || 0);
  if (Number(reservationRow.balancePaid || 0) !== 1 && balanceAmount > 0) {
    out.payment = {
      mode: 'deposit',
      depositAmount: Number(reservationRow.depositAmount || 0),
      balanceAmount,
      balanceDueDate: reservationRow.balanceDueDate || null,
    };
  }
  return out;
}

// A link retired by the stay's own payment may have been paid anyway (the guest still holds its URL):
// settle it now, so the double payment is flagged while the guest is on the page. The page polls every few
// seconds, so a link is asked about at most once per OWED_RETRY_MINUTES (the webhook covers the rest), and a
// rate limit stops the loop (specs/payments/payment-polling-fair-use.md).
const OWED_RETRY_MINUTES = 5;
async function settleOwedRetiredLinks(devisId) {
  const provider = paymentProviders.declared();
  if (!provider) return;
  try {
    const now = Date.now();
    const owed = paymentLinksModel.listForReservation(devisId)
      .filter((l) => l.status === 'cancelled' && l.remoteCancelPendingAt && l.providerLinkId && l.provider === provider.id)
      .filter((l) => !(Date.parse(l.lastPolledAt) > now - OWED_RETRY_MINUTES * 60 * 1000));
    for (const l of owed) {
      paymentLinksModel.touchPolled(l.id);
      const { stoppedBy } = await retryPendingCancellations({ ...buildPaymentEffectDeps(), provider, only: l.id });
      if (stoppedBy) break;
    }
  } catch (e) { /* best-effort — the poll retries */ }
}

// specs/payments/payment-link-lifecycle.md rule 30 — a lapsed link may still have been paid (a payment in flight at
// its deadline): while its last look is pending, or for 24 h after it lapsed, the page reads it once per
// OWED_RETRY_MINUTES. No lapse timestamp is stored: a lapse writes its moment into `expiresAt` (rule 8);
// a stay-started lapse without one counts from 00:00 Paris on the arrival day (rule 9).
const LAPSED_READ_HOURS = 24;
function lapsedAtMs(link, devisRow) {
  const end = paymentLinksModel.knownExpiryMs(link.expiresAt);
  if (end != null) return end;
  if (link.cancelReason === 'stay-started' && devisRow.startDate) return new Date(`${String(devisRow.startDate).slice(0, 10)}T00:00:00`).getTime();
  return null;
}

function lapsedReadDue(link, devisRow, nowMs) {
  if (Date.parse(link.lastPolledAt) > nowMs - OWED_RETRY_MINUTES * 60 * 1000) return false;
  const { lastLookAt } = publicPaymentControllerModel.findPaymentLinksLastLookAtById(db, link.id) || {};
  if (lastLookAt) return true;
  const lapsedMs = lapsedAtMs(link, devisRow);
  return lapsedMs != null && nowMs - lapsedMs < LAPSED_READ_HOURS * 60 * 60 * 1000;
}

function lookOwed(link) {
  const row = publicPaymentControllerModel.findPaymentLinksLastLookAtRemoteCancelPendingAtById(db, link.id) || {};
  return Boolean(row.lastLookAt || row.remoteCancelPendingAt);
}

// The devis's latest link, when it lapsed: booked here if the provider says it was paid.
async function readLapsedLink(devisRow) {
  const latest = paymentLinksModel.listForReservation(devisRow.id)[0];
  if (!latest || latest.status !== 'expired') return null;
  const provider = paymentProviders.declared();
  if (!provider || !latest.providerLinkId || latest.provider !== provider.id || !lapsedReadDue(latest, devisRow, Date.now())) return latest;
  try {
    paymentLinksModel.touchPolled(latest.id);
    const pay = await provider.getPayment(latest.providerLinkId, { origin: 'public-payment' });
    if (pay.paid) await processPaidLink({ ...buildPaymentEffectDeps(), link: latest, paidPayment: pay, provider });
  } catch (e) { /* best-effort — the lifecycle pass reads it too */ }
  return paymentLinksModel.findById(latest.id);
}

async function status(req, res) {
  const id = Number(req.params.id);
  const token = req.query && req.query.token;
  const { row, error } = loadPublicDevis(id, token);
  if (error === 'not_found') return failT(res, req, 404, 'DEVIS_NOT_FOUND', 'devisNotFound');

  const asConfirmed = (rid) => {
    const r = publicPaymentControllerModel.findReservationsById(db, rid);
    // The stay the devis became was cancelled: the page must not claim a confirmed booking.
    if (r && r.kind === 'cancelled') return ok(res, { status: 'cancelled' });
    return ok(res, { status: r && r.bookingConflictAt ? 'conflict' : 'confirmed', ...recap(r) });
  };
  // Already confirmed (by the webhook / a prior poll)? loadPublicDevis tags it `already_converted`.
  if (error === 'already_converted') {
    await settleOwedRetiredLinks(id);
    return asConfirmed(row.convertedReservationId);
  }

  // On-demand reconciliation: if the devis's open link (deposit OR full, per the property's mode) is paid
  // at Qonto but not yet processed, process it now (best-effort) so the success page sees `confirmed`
  // without waiting for the cron.
  const mode = resolvePublicPaymentMode(db, row.propertyId, depositPaymentCents(db, id, row));
  const link = paymentLinksModel.findOpenForReservation(id, mode)
    || paymentLinksModel.findOpenForReservation(id, mode === 'deposit' ? 'full' : 'deposit');
  const provider = paymentProviders.declared();
  if (link && link.providerLinkId && provider && link.provider === provider.id) {
    try {
      // Exempt from the poll cadence (the guest is waiting on this page), but the call still counts
      // towards it (specs/payments/payment-polling-fair-use.md rules 4 and 10). The provider records a failure
      // where the operator reads it (specs/settings/qonto-settings-in-app.md §3 rule 14).
      paymentLinksModel.touchPolled(link.id);
      const pay = await provider.getPayment(link.providerLinkId, { origin: 'public-payment' });
      if (pay.paid) {
        await processPaidLink({ ...buildPaymentEffectDeps(), link, paidPayment: pay, provider });
        const reloaded = publicPaymentControllerModel.findReservationsConvertedReservationIdById(db, id);
        if (reloaded && reloaded.convertedReservationId) return asConfirmed(reloaded.convertedReservationId);
        return ok(res, { status: 'paid' });
      }
    } catch (e) { /* best-effort — fall through to pending */ }
  }
  const lapsed = link ? null : await readLapsedLink(row);
  await settleOwedRetiredLinks(id);
  const converted = publicPaymentControllerModel.findReservationsConvertedReservationIdById(db, id);
  if (converted && converted.convertedReservationId) return asConfirmed(converted.convertedReservationId);
  // Rule 30 — nothing open and the latest link lapsed unpaid: the page stops waiting (additive value). Unpaid
  // is established only once no look is owed: while the deactivation or the last look is pending, a payment
  // in flight at the deadline may still land, so the page keeps waiting (review of #897).
  if (lapsed && lapsed.status === 'expired') return ok(res, { status: lookOwed(lapsed) ? 'pending' : 'expired' });
  if (lapsed && lapsed.status === 'paid') return ok(res, { status: 'paid' });
  return ok(res, { status: 'pending' });
}

module.exports = { pay, status, requireProvider, __test: { buildReturnUrl: returnUrlFor } };
