/**
 * Payment poll + webhook core (specs/payments/online-payments-qonto.md §3.3 / §3.4,
 * specs/site/public-online-payment.md §3/§3bis), provider-neutral since
 * specs/plugins/plugins-phase-3a-online-payment.md rules 2, 4, 8.
 *
 * `processPaidLink` is the single idempotent effect of a PAID link — shared by the cron/on-demand
 * **poll** (`runPaymentPoll`) and the provider's **webhook**. Every dependency is injected so it's
 * unit-testable without network or the prod DB:
 *   - paymentLinksModel : retireSettled() / settledBucketDateOf() / markRetiredLinkPaid() / retireExpired() / lapseIfOpen() / listPollable() / touchPolled() /
 *                         hasKnownExpiry() / markPaid() / updateStatus() / listRemoteCancelPending() / clearRemoteCancelPending() /
 *                         setLastLook() / claimLastLook() / claimDeactivationAlert()
 *   - provider          : the payment provider (utils/paymentProviders) — getPayment / getLinkStatus / cancelLink
 *   - devisModel        : convertToReservation(id)
 *   - database          : better-sqlite3 handle (bookingConflictAt)
 *   - recordPayment?    : ({ reservationId, bucket }) → records the paid bucket (utils/stayPaymentRecorder)
 *   - sendConfirmation? : (reservationId) => send the confirmation email (best-effort)
 *   - checkConflict?    : ({ reservationId }) => boolean — dates no longer free at conversion
 *   - notifyConflict?   : (reservationId) => notify the admin of an over-booked paid booking (best-effort)
 *   - notifyPaidAfterCancel? : (link, { settledOn }?) => tell the admin a cancelled link was paid (best-effort,
 *                              rule 8; `settledOn` = the bucket was settled another way before, rule 24;
 *                              `orphan` = the stay row is gone, specs/payments/payment-link-lifecycle.md rule 3)
 *   - notifyPaymentReceived? : (link) => tell the operator an ordinary online payment was recorded (best-effort,
 *                              specs/payments/online-payment-notices.md rules 1-4)
 *   - sendBalanceReceived?   : (reservationId) => the guest's « Solde reçu » receipt, gated by its template's mode (rule 7)
 *   - notifyDeactivationStuck? : (link, { providerLabel }) => a lapsed link still active after 24 h (rule 20)
 *   - notifyPaymentInFlight?   : (link) => a payment in flight 24 h after a `dates-taken` withdrawal (rule 64)
 *
 * Idempotent: a link already `paid` is never re-listed by the poll; converting an already-converted devis
 * only records the bucket again, which the recorder ignores; a webhook replay re-runs the same no-ops.
 */

const {
  owedOnBasket, owedOnDuplicate, owedOnLinkPayment, duplicatePayment, doublePaymentEffect, fullOverDeposit, duplicateOnSolde, flagRefundOwed,
} = require('../../pricing/utils/pricing/refunds/owed');
const finance = require('../ports/finance');
const devis = require('../ports/devis');
const pluginHost = require('../../settings/ports/pluginHost');
const obligations = (database) => ({
  forLink: (linkId, origin) => finance.refundObligationForLinkIn(database, linkId, origin),
  open: (entry) => finance.openRefundObligationIn(database, entry),
});
const paymentPollRunnerModel = require('../models/paymentPollRunnerModel');
const stayPaymentWritesModel = require('../../reservations/models/stayPaymentWritesModel');

// Money already received: a failed contribs capture never loses it (utils/stayPaymentRecorder).
function recordOn(database) {
  return (payment) => {
    const { recordStayPayment, depsFor } = require('../../reservations/utils/stayPaymentRecorder');
    return recordStayPayment(depsFor(database), { ...payment, keepPaymentOnCaptureFailure: true });
  };
}

const { linkAmountCents, acompteIsLinkMoney, bookPaidAfterAmountChange } = finance;
const { withConvertedDevis } = require('../../clients/utils/deletionGuard');
const { LINK_REASONS } = require('../../../shared/paymentLinks');
const { unavailableNights } = require('../../reservations/utils/closedStayDates');

const STANDALONE_SALE_SOURCE = 'standalone-sale';

// Apply the business consequence of a PAID link. A deposit OR a full payment on a devis converts it to a
// reservation; a full payment marks it fully settled (deposit + balance). On conversion the dates are
// re-checked (the devis never blocked them) — a conflict flags the reservation + surfaces `conflict:true`.
// The bucket goes through the same recorder as a manual tick (rule 1).
function applyPaidEffect({ database, devisModel, link, checkConflict, paidDate = null, paidAt = null, recordPayment = recordOn(database), settledAlready = false }) {
  if (link.saleRef) {
    // SDK 2.33.0 — a link with no stay that bills a plugin's own basket is settled by that plugin, like a stay's (below).
    const basket = basketOfLink(database, link);
    if (basket && basket.source !== STANDALONE_SALE_SOURCE) return settleBasket({ database, link, basket, paidDate, paidAt, stayExists: false });
    // the outside-visit spec rule 41 — a link that bills an outside sale settles that document, never a stay.
    return require('./standaloneSaleLinks').settlePaidLink({ link, paidDate, paidAt });
  }
  const row = paymentPollRunnerModel.findReservationsById(database, link.reservationId);
  // specs/guest-app/guest-app.md rules 35-36 — a link that bills its own basket is settled by the plugin that owns the basket,
  // whatever became of the stay: a cancelled or deleted stay is the owner's to refuse (its order flagged, the money
  // « à rembourser »). A stay gone keeps the admin's orphan alert.
  if (link.type === 'complement') {
    const basket = basketOfLink(database, link);
    if (basket) {
      const settled = settleBasket({ database, link, basket, paidDate, paidAt, stayExists: Boolean(row) });
      return row ? settled : { ...settled, effect: 'no-reservation' };
    }
  }
  if (!row) return { effect: 'no-reservation' };
  // Complement-request spec rule 5 — a link asking the stay's own complement (no basket) marks that complement paid.
  if (link.type === 'complement') {
    if (row.kind === 'cancelled') return { effect: 'reservation-cancelled' };
    const booked = bookPaidAfterAmountChange({ database, recordPayment }, link, { paidDay: paidDate, via: 'un lien de paiement' });
    return { ...booked, reservationId: row.convertedReservationId || row.id, conflict: false };
  }
  // A payment that lands after the stay was cancelled is money to refund, never a paid stay.
  if (row.kind === 'cancelled') return { effect: 'reservation-cancelled' };
  // A devis link keeps the devis id once the devis is converted: the stay it became is the one that counts.
  const convertedRow = row.kind === 'devis' && row.convertedReservationId
    ? paymentPollRunnerModel.findReservationsById(database, Number(row.convertedReservationId)) : null;
  if (convertedRow && convertedRow.kind === 'cancelled') return { effect: 'reservation-cancelled' };


  // specs/payments/direct-installments.md rule 15 — a paid link of an installment marks that installment paid.
  if (link.type === 'installment') {
    const { recordInstallmentPayment } = require('./installmentPayment');
    const { emit } = pluginHost;
    // Booked at what the link really charged: a link retired by a rebalance and paid anyway keeps its amount.
    const booked = recordInstallmentPayment({ db: database, emit }, {
      installmentId: link.installmentId, paidDate, method: 'link', amountCents: link.amountCents,
    });
    // Rule 34 — money with no installment to land on, or on one already collected, is the admin's to sort out.
    if (!booked.found) return { effect: 'installment-unallocated' };
    if (!booked.flipped && !settledAlready) return { effect: 'installment-double-payment' };
    return { effect: 'installment-marked' };
  }

  // specs/payments/quote-full-or-installments.md rule 17 — the « Payer l'acompte » link of a devis: the guest chose the three installments.
  // The entry point converts the devis, creates the plan as printed and marks installment 1 paid.
  if (link.type === 'installment-deposit') return applyInstallmentDepositEffect({ database, link, row, convertedRow, checkConflict, paidDate });

  const isDeposit = link.type === 'deposit';
  const isFull = link.type === 'full';

  // Deposit or full payment on a DEVIS → confirm the stay (convert) and mark paid.
  if ((isDeposit || isFull) && row.kind === 'devis') {
    let reservationId = row.convertedReservationId;
    let effect = 'already-converted';
    if (!reservationId) {
      // Unpaid-quote spec rule 3 — a link paid after the quote's voucher was given back holds it again for what its balance still covers.
      finance.reclaimPrepaid(link.reservationId);
      const conv = devisModel.convertToReservation(link.reservationId, { allowConflict: true, paidLinkType: link.type });
      if (conv && conv.error) return { effect: 'convert-failed', error: conv.error };
      reservationId = conv.data.reservationId;
      effect = 'converted';
      try {
        devis.recordConfirmedByLink(database, {
          devisId: link.reservationId, reservationId, linkType: link.type, amountCents: Number(link.amountCents),
        });
      } catch { /* the home row is a courtesy: the conversion stands */ }
    }
    if (effect === 'already-converted') {
      const second = secondPaidLink(database, link, reservationId, isFull);
      if (second) {
        // Acompte paid, then the full link: only the acompte part is paid twice, the rest is the solde.
        if (second.duplicateCents != null) recordPayment({ reservationId, bucket: 'balance', paidDate });
        return doublePaymentEffect(second.duplicateCents, { reservationId, conflict: false });
      }
    }
    if (!settledAlready && effect === 'already-converted' && bucketAlreadySettled(convertedRow, link.type)) {
      return { effect: 'double-payment', reservationId, conflict: false };
    }
    const conflict = flagConflictIfAny({ database, checkConflict, reservationId });
    // specs/payments/payment-link-lifecycle.md rule 55 (audit R10-1) — defence in depth: a devis that reached closed nights
    // anyway is booked, but its guest is never confirmed there.
    const closed = closedNightsOf(database, reservationId);
    // The quote can be re-priced after its link was minted, and a link older than the tourist-tax rule
    // charges less than the quote asks: what the guest paid is booked, never the quote's amount.
    // A legacy devis stored without its split (both NULL) has no amount to compare with.
    // An already converted devis is compared with the stay it became, which the fiche may have re-priced.
    // A quote converted just now is compared with the stay it became: the conversion re-prices it when its promo code is gone.
    const pricedStay = effect === 'converted' ? paymentPollRunnerModel.findReservationsById(database, Number(reservationId)) : convertedRow;
    const priced = pricedStay && pricedStay.kind === 'reservation' ? pricedStay : row;
    const hasSplit = priced.depositAmount != null && priced.balanceAmount != null;
    // SDK 2.33.0 (specs/gift-vouchers/gift-vouchers.md rule 38) — a quote that holds prepaid money was charged what the mode asks LESS that money.
    const prepaidReduction = hasSplit && effect === 'converted' ? prepaidReductionOf(link, priced) : 0;
    const expectedCents = hasSplit ? linkAmountCents(link.type, priced) - prepaidReduction : null;
    const settlePrepaid = () => settlePrepaidOf({ database, link, stayId: reservationId, paidDate });
    if (expectedCents != null && link.amountCents != null && Number(link.amountCents) !== expectedCents) {
      const booked = bookPaidAfterAmountChange({ database, recordPayment }, link, { paidDay: paidDate });
      if (prepaidReduction > 0) settlePrepaid();
      return { effect: booked.effect, reservationId, conflict, closed, justConverted: effect === 'converted', amountMismatch: mismatchOf(link, priced, database, paidDate) };
    }
    recordPayment({ reservationId, bucket: isFull ? 'full' : 'deposit', paidDate });
    if (prepaidReduction > 0) settlePrepaid();
    return { effect, reservationId, conflict, closed };
  }

  // A link minted on the stay itself, paid after another link of the same stay (its own or the devis it
  // came from) already took the money: a refund to make, like two links of one devis.
  if ((isDeposit || isFull) && row.kind === 'reservation') {
    const second = secondPaidLink(database, link, row.id, isFull);
    if (second) {
      if (second.duplicateCents != null) recordPayment({ reservationId: row.id, bucket: 'balance', paidDate });
      return doublePaymentEffect(second.duplicateCents, { reservationId: row.id, conflict: false });
    }
  }

  if (link.type === 'balance' && row.kind === 'reservation' && Number(row.balancePaid || 0) === 1) {
    const owners = withConvertedDevis(database, [Number(row.id)]);
    const earlier = paymentPollRunnerModel.findPaymentLinksByReservationIdAndType(database, owners.map(() => '?').join(','), ...owners, Number(link.id));
    if (earlier) return doublePaymentEffect(null, { reservationId: row.id, conflict: false });
  }

  if (!settledAlready && bucketAlreadySettled(row, link.type)) {
    return { effect: 'double-payment', reservationId: row.id, conflict: false };
  }

  if (isDeposit) {
    recordPayment({ reservationId: link.reservationId, bucket: 'deposit', paidDate });
    return { effect: 'deposit-marked' };
  }

  // balance / full on an existing reservation → the stay is fully paid pre-arrival. A full link charged
  // the acompte too when there is one (specs/payments/deposit-blocks-the-dates.md rule 18): both buckets.
  if (link.type === 'balance' || isFull) {
    const coversDeposit = isFull && Number(row.depositAmount || 0) > 0;
    recordPayment({ reservationId: link.reservationId, bucket: coversDeposit ? 'full' : 'balance', paidDate });
    return { effect: 'balance-marked' };
  }
  return { effect: 'noop' };
}

// Rule 17 — a paid `installment-deposit` link. On a devis: converted by the one entry point (the money is in, so a clash is flagged, never refused).
// On a stay whose plan still waits for its Acompte: that installment is marked. Anything else is money without a row to land on.
function applyInstallmentDepositEffect({ database, link, row, convertedRow, checkConflict, paidDate }) {
  if (row.kind === 'devis' && !row.convertedReservationId) {
    // A link that no longer asks installment 1 of the offer as it stands, or a devis re-priced since its printed offer: the match is not certain
    // (rule 17, edge case « Devis re-priced »). The money is real: the operator's home row « Virement à rattacher à un devis » takes it.
    const current = require('../../pricing/utils/quoteInstallmentDeposit').installmentDepositOf(database, row.id);
    const moved = !current || current.amountCents !== Number(link.amountCents);
    const done = moved ? { ok: false, reason: 'repriced' } : devis.confirmDevisPayment(database, {
      devisId: row.id, choice: 'installments', paidDate, method: 'link', source: 'link', allowConflict: true, announce: false, emitCreated: false, paidAmountCents: Number(link.amountCents), verifyOffer: true,
    });
    if (!done.ok && (done.reason === 'repriced' || done.reason === 'no-offer')) {
      devis.upsertDevisTransferIn(database, {
        devisId: row.id, creditId: `link:${link.id}`, choice: 'installments', amountCents: Number(link.amountCents), reason: done.reason,
        detail: { devisNumber: row.devisNumber || '', clientName: devis.devisClientName(database, row.id), confirmable: false, counterparty: 'Lien « Payer l’acompte »', settledAt: paidDate || null },
      });
      return { effect: 'devis-repriced', reservationId: null, reason: done.reason };
    }
    if (!done.ok) return { effect: 'convert-failed', error: done.message || done.reason };
    const conflict = flagConflictIfAny({ database, checkConflict, reservationId: done.reservationId });
    return { effect: 'converted', reservationId: done.reservationId, conflict, closed: closedNightsOf(database, done.reservationId) };
  }
  const stay = convertedRow || row;
  const first = stay && stay.kind === 'reservation' ? require('../models/installmentsModel').listFor(stay.id)[0] : null;
  if (!first || Number(first.paid) === 1) return { effect: 'installment-unallocated', reservationId: stay ? stay.id : null };
  const { recordInstallmentPayment } = require('./installmentPayment');
  const booked = recordInstallmentPayment({ db: database, emit: pluginHost.emit }, {
    installmentId: first.id, paidDate, method: 'link', amountCents: Number(link.amountCents),
  });
  return booked.flipped ? { effect: 'already-converted', reservationId: stay.id, conflict: false } : { effect: 'installment-unallocated', reservationId: stay.id };
}

// What the prepaid money held for the link's quote takes off the link's own amount (`publicPaymentController.pay` minted it so).
function prepaidReductionOf(link, stay) {
  const held = finance.heldPrepaidCents(link.reservationId);
  return held > 0 ? Math.min(held, linkAmountCents(link.type, stay)) : 0;
}

// Redeems the held money and writes its settlements; the payment itself stays recorded whatever happens here.
function settlePrepaidOf({ database, link, stayId, paidDate }) {
  try {
    finance.settlePrepaidAtConversion({
      database, devisId: link.reservationId, stayId, linkType: link.type, linkCents: Number(link.amountCents), paidDate,
    });
  } catch (err) {
    console.error('[payments] could not record the prepaid money of a paid link:', err && err.message); // eslint-disable-line no-console
  }
}

function basketOfLink(database, link) {
  const row = paymentPollRunnerModel.findPaymentLinksBasketJsonById(database, Number(link.id));
  try {
    const basket = row && row.basketJson ? JSON.parse(row.basketJson) : null;
    return basket && typeof basket.source === 'string' ? basket : null;
  } catch {
    return null;
  }
}

// Rules 35-36 — the live plugin that declared the basket's source settles it (`ctx.paymentBasket`). Money it keeps
// nothing for (`refundOwed`: an order the plugin could no longer honour) is flagged on the link — the ledger shows
// it « à rembourser » — and written in the stay's history; `refundCents` (below the link's amount) flags only that part,
// the gap between what was paid and what the basket finally cost. With no live owner the money is the admin's to sort out.
function settleBasket({ database, link, basket, paidDate, paidAt, stayExists = true }) {
  const { registry } = pluginHost;
  const stayId = link.reservationId == null ? null : Number(link.reservationId);
  const owner = registry.all().filter((r) => registry.isLive(r.id))
    .flatMap((r) => (r.paymentBaskets || []).map((b) => ({ id: r.id, ...b })))
    .find((b) => b.source === basket.source);
  if (!owner) return { effect: 'basket-unallocated' };
  const paid = paymentPollRunnerModel.findPaymentLinksProviderPaymentIdPaidAtById(database, Number(link.id)) || {};
  let outcome;
  try {
    outcome = owner.paid({
      reservationId: stayId,
      ref: basket.ref,
      linkId: Number(link.id),
      amountCents: Number(link.amountCents),
      paidDate,
      paidAt: paidAt || paid.paidAt || null,
      providerPaymentId: paid.providerPaymentId || null,
    }) || {};
  } catch (err) {
    console.error(`[plugin:${owner.id}] payment basket failed:`, err && err.message); // eslint-disable-line no-console
    return { effect: 'basket-unallocated' };
  }
  if (outcome.refundOwed) {
    const paidCents = Number(link.amountCents || 0);
    const owed = owedOnBasket({ paidCents, refundCents: outcome.refundCents, honoured: false, reason: outcome.reason });
    // Rule 75 — a plugin that sold the basket and could no longer honour it says so: `orderConflict`; any other basket is `basket`.
    const origin = outcome.origin === 'orderConflict' ? 'orderConflict' : 'basket';
    const part = owed.owedCents < paidCents ? owed.owedCents : null;
    paymentPollRunnerModel.updatePaymentLinksBasketJson(database, JSON.stringify(flagRefundOwed(basket, part)), Number(link.id));
    // Rule 75 — the register holds it too (the basket's flag and the history are kept in step), once per link.
    if (stayExists && owed.owedCents > 0 && !obligations(database).forLink(link.id, origin)) {
      obligations(database).open({ reservationId: Number(link.reservationId), origin, paymentLinkId: Number(link.id), amountCents: owed.owedCents, reason: owed.reason });
    }
    const { formatEuros } = require('../../reservations/utils/reservationLedger');
    const amount = part ? `${formatEuros(part / 100)} sur ${formatEuros(paidCents / 100)}` : formatEuros(paidCents / 100);
    if (stayExists) {
      stayPaymentWritesModel.insertUpdateHistoryRow(database, Number(link.reservationId), JSON.stringify([{
          field: 'refundOwed', label: 'Remboursement à faire', from: '', to: `${amount} payés (lien ${link.id}) : ${outcome.reason || 'achat non honoré'}, à rembourser depuis l’espace du prestataire`,
        }]));
    }
    return { effect: 'basket-refund-owed', reservationId: stayId, ...(part ? { refundCents: part } : {}) };
  }
  return { effect: String(outcome.effect || 'basket-settled'), reservationId: stayId };
}

function closedNightsOf(database, stayId) {
  return Boolean(require('../../reservations/utils/closedStayDates').closedDatesRefusal(database, stayId));
}

// Rule 39 — the bucket a link pays was already collected another way (the arrival payment, a tick by hand):
// the payment is neither recorded nor confirmed again, and `processPaidLink` compares the two days (rule 24).
function bucketAlreadySettled(stay, type) {
  if (!stay || stay.kind !== 'reservation') return false;
  if (type === 'deposit') return Number(stay.depositPaid || 0) === 1 || Number(stay.depositPaidCash || 0) === 1;
  if (type === 'balance' || type === 'full') return Number(stay.balancePaid || 0) === 1 || Number(stay.balancePaidCash || 0) === 1;
  return false;
}

// Rule 44 — what the alert compares the payment with: a full link paid on a stay whose acompte is already
// collected is booked as the solde, so the amount to chase or refund is read against the solde alone.
// Rule 45 — unless that acompte was ticked the day of the payment: it is then the link's own money, booked
// with the solde, and the link is compared with the whole amount.
function alertExpectedCents(link, stay, database = null, paidDay = null) {
  const depositCollected = Number(stay.depositPaid || 0) === 1 && Number(stay.depositAmount || 0) > 0;
  return String(link.type) === 'full' && depositCollected && Number(stay.balancePaid || 0) !== 1
    && !(database && acompteIsLinkMoney(database, link, stay, paidDay))
    ? linkAmountCents('balance', stay) : linkAmountCents(link.type, stay);
}

// Online-payment rule 47 — what the admin is told about a link paid for another amount. A payment booked as the
// acompte (an acompte link, or a full link short of the acompte) records the acompte at what was received and
// lets the solde absorb the gap (pre-arrival total unchanged): it carries the resulting solde (`balanceCents`),
// and `excessCents` when the payment exceeds the whole pre-arrival total. Read on the stay before the booking.
// Rule 48 — an acompte link paid on a stay switched to « Sans acompte » re-enables it: `depositReenabled`.
// Rule 49 — on a solde already collected, `balanceSettled`, `balanceCents` is that solde, the excess `excessCents`.
function mismatchOf(link, stay, database, paidDay) {
  const receivedCents = Number(link.amountCents);
  const depositCents = Math.round(Number(stay.depositAmount || 0) * 100);
  const depositSettled = Number(stay.depositPaid || 0) === 1 || Number(stay.depositPaidCash || 0) === 1;
  const bookedAsDeposit = String(link.type) === 'deposit'
    || (String(link.type) === 'full' && (!depositSettled || acompteIsLinkMoney(database, link, stay, paidDay))
      && Number(stay.depositDisabled || 0) !== 1 && depositCents > 0 && receivedCents <= depositCents);
  if (bookedAsDeposit) {
    const storedBalanceCents = Math.round(Number(stay.balanceAmount || 0) * 100);
    const preArrival = depositCents + storedBalanceCents;
    // Rule 49 — a solde already collected keeps its amount: the acompte lands on top of it.
    const balanceSettled = Number(stay.balancePaid || 0) === 1 || Number(stay.balancePaidCash || 0) === 1;
    const balanceCents = balanceSettled ? storedBalanceCents : Math.max(0, preArrival - receivedCents);
    const { excessCents } = owedOnLinkPayment({ paidCents: receivedCents + balanceCents, expectedCents: preArrival });
    return {
      expectedCents: depositCents, receivedCents, balanceCents,
      ...(balanceSettled ? { balanceSettled: true } : {}),
      ...(String(link.type) === 'deposit' && Number(stay.depositDisabled || 0) === 1 ? { depositReenabled: true } : {}),
      ...(excessCents > 0 ? { excessCents } : {}),
    };
  }
  return { expectedCents: alertExpectedCents(link, stay, database, paidDay), receivedCents };
}

// Only the acompte wording says whether the confirmation went out; the other alerts always state it is held.
function alertOptions(amountMismatch, confirmationSent) {
  return amountMismatch.balanceCents != null ? { amountMismatch, confirmationSent } : { amountMismatch };
}

// Rule 43 — a bucket collected at the door is never the link's money, so rule 24's same-day reading does not apply.
function atArrival(paymentLinksModel, link) {
  return typeof paymentLinksModel.settledAtArrival === 'function' && paymentLinksModel.settledAtArrival(link);
}

// Two live links of one quote both paid (a retried request minted twice): the second money is a refund
// to make, not a second payment to record or a second confirmation to send.
// The links of the stay and of the devis it came from count together: a devis link keeps the devis id.
function secondPaidLink(database, link, reservationId, isFull) {
  const owners = withConvertedDevis(database, [Number(reservationId), Number(link.reservationId)]);
  const others = paymentPollRunnerModel.listPaymentLinksByReservationIdAndType(database, owners.map(() => '?').join(','), ...owners, Number(link.id));
  if (others.length === 0) return null;
  const flags = paymentPollRunnerModel.findReservationsDepositPaidBalancePaidById(database, Number(reservationId));
  if (!flags) return null;
  // An acompte link and a full link both settle the acompte. Acompte first, then the full link: the
  // acompte part is the only duplicate, the surplus is the solde (only while the solde is still open).
  const deposit = others.find((o) => o.type === 'deposit');
  if (isFull && deposit && Number(flags.depositPaid || 0) === 1) {
    if (Number(flags.balancePaid || 0) === 1) return duplicatePayment(null);
    return duplicatePayment(fullOverDeposit({ depositCents: deposit.amountCents, linkCents: link.amountCents }));
  }
  if (others.some((o) => o.type !== link.type)) return Number(flags.depositPaid || 0) === 1 ? duplicatePayment(null) : null;
  if (!others.some((o) => o.type === link.type)) return null;
  return Number(flags.depositPaid || 0) === 1 && (!isFull || Number(flags.balancePaid || 0) === 1) ? duplicatePayment(null) : null;
}

// The stay a `full` link pays on when its acompte is already collected and its solde is not. The duplicate is
// what the link brought beyond the solde still owed (rule 41); a link whose amount no longer matches the stay
// carries `mismatch` instead, and is booked at what it brought. An acompte ticked the day of the payment, with
// no paid acompte or full link behind it, is the money the operator saw arrive (rule 42): `sameDay`.
function fullAfterDeposit(database, link, paidDay = null) {
  if (String(link.type) !== 'full') return null;
  const own = paymentPollRunnerModel.findReservationsById(database, Number(link.reservationId));
  if (!own) return null;
  const stay = own.kind === 'devis' && own.convertedReservationId
    ? paymentPollRunnerModel.findReservationsById(database, Number(own.convertedReservationId)) : own;
  if (!stay || stay.kind !== 'reservation') return null;
  if (Number(stay.depositPaid || 0) !== 1 || Number(stay.balancePaid || 0) === 1 || !(Number(stay.depositAmount || 0) > 0)) return null;
  const linkCents = Number(link.amountCents || 0);
  const expectedCents = linkAmountCents('full', stay);
  const found = { stayId: stay.id, ...duplicatePayment(0), mismatch: null, sameDay: acompteIsLinkMoney(database, link, stay, paidDay) };
  if (stay.balanceAmount != null && linkCents !== expectedCents) {
    found.mismatch = mismatchOf(link, stay, database, paidDay);
    return found;
  }
  if (found.sameDay) return found;
  return { ...found, ...duplicatePayment(duplicateOnSolde({ linkCents, balanceCents: Math.round(Number(stay.balanceAmount || 0) * 100) })) };
}

function recordRefundOwed(database, reservationId, link, duplicate = null) {
  const { owedCents } = owedOnDuplicate({ paidCents: Number(link.amountCents || 0), ...duplicatePayment(duplicate) });
  if (owedCents > 0 && !obligations(database).forLink(link.id, 'duplicatePayment')) {
    obligations(database).open({ reservationId: Number(reservationId), origin: 'duplicatePayment', paymentLinkId: Number(link.id), amountCents: owedCents, reason: 'payé deux fois' });
  }
  const amount = require('../../reservations/utils/reservationLedger').formatEuros(owedCents / 100);
  stayPaymentWritesModel.insertUpdateHistoryRow(database, Number(reservationId), JSON.stringify([{
      field: 'refundOwed', label: 'Remboursement à faire', from: '', to: `${amount} payés deux fois (lien ${link.id}) : à rembourser depuis l’espace du prestataire`,
    }]));
}

function flagConflictIfAny({ database, checkConflict, reservationId }) {
  if (typeof checkConflict !== 'function') return false;
  let conflict = false;
  try { conflict = Boolean(checkConflict({ reservationId })); } catch { conflict = false; }
  if (conflict) {
    stayPaymentWritesModel.updateReservationsBookingConflictAt(database, new Date().toISOString(), reservationId);
  }
  return conflict;
}

// specs/payments/reservation-payment-ledger.md rule 47 — an OPEN link paid for an amount the reservation no
// longer asks for. The HTTP save retires such a link (rule 29), but a stay re-priced through
// `performUpdate` (plugins, SAS, arrival payment) keeps it open; ticking the bucket would then record
// the new amount as received. The money is booked at the link's amount instead, exactly as for a
// retired link (rule 31), and the admin is told like for that one (online-payment rule 47: `amountMismatch`,
// read on the row before the booking rewrites it, so no confirmation goes out). Null when the amounts agree, for a devis, or when the bucket was already
// perceived another way (the idempotent recorder below then records nothing, as before).
function bookIfAmountChanged({ database, link, paidDate, recordPayment }) {
  if (!database || !['deposit', 'balance', 'full'].includes(String(link.type))) return null;
  const row = paymentPollRunnerModel.findReservationsById(database, Number(link.reservationId));
  if (!row || String(row.kind) !== 'reservation') return null;
  const column = { deposit: 'depositAmount', balance: 'balanceAmount', full: 'balanceAmount' }[link.type];
  if (row[column] == null) return null;
  const expected = linkAmountCents(link.type, row);
  if (expected == null || Number(link.amountCents) === expected) return null;
  const amountMismatch = mismatchOf(link, row, database, paidDate);
  const booked = bookPaidAfterAmountChange({ database, recordPayment: recordPayment || recordOn(database) }, link, { paidDay: paidDate });
  return booked.effect === 'double-payment' ? null : { ...booked, amountMismatch };
}

const stayIsMissing = (database, link) => Boolean(database) && !link.saleRef && !paymentPollRunnerModel.findReservationsExistsById(database, Number(link.reservationId));
const orphanAlert = (pay, paidAt) => ({ orphan: true, paidAt: paidAt || (pay && pay.paidAt) || null, providerPaymentId: (pay && pay.paymentId) || null });

// A paid link confirms the stay (→ confirmation email) for the deposit (use case 1) and full-payment
// (use case 2) flows; a balance payment is a later top-up, not the initial confirmation.
const CONFIRMING_TYPES = new Set(['deposit', 'full', 'installment-deposit']);
// The effects of an ordinary online payment: the bucket was ticked, nothing else needs the operator.
// specs/sas/arrival-sas-rework.md rule 36 — a guest's « Régler ma note » payment is announced too.
const ANNOUNCED_EFFECTS = new Set(['converted', 'already-converted', 'deposit-marked', 'balance-marked', 'installment-marked', 'guest-note-paid']);
const CONFIRMING_EFFECTS = new Set(['converted', 'already-converted', 'deposit-marked', 'balance-marked', 'deposit-booked', 'balance-booked', 'full-booked']);

// specs/payments/payment-link-lifecycle.md rule 70 — the siblings (same stay) of a link that settled their bucket are
// deactivated at the provider right after the payment, through the owed-deactivation path (it reads each one first, so a
// sibling paid meanwhile meets the double-payment handling). Never awaited by the payment response (the webhook and the
// public status must not wait on the provider); skipped while a pass is already running; stopped by a rate limit.
// Best effort: whatever is left stays owed, and the next pass retries it.
function deactivateSiblingsAtOnce({ retired, paidLink, provider, paymentLinksModel, ...deps }) {
  const state = retryState.get(paymentLinksModel);
  if (state && state.running.size > 0) return Promise.resolve();
  const siblings = (retired || []).filter((l) => l.providerLinkId && l.provider === provider.id
    && Number(l.reservationId) === Number(paidLink.reservationId));
  return (async () => {
    for (const sibling of siblings) {
      const { stoppedBy } = await retryPendingCancellations({ ...deps, paymentLinksModel, provider, only: sibling.id });
      if (stoppedBy) break;
    }
  })().catch((err) => console.error('[payments] immediate sibling deactivation failed:', err && err.message ? err.message : err));
}

// The shared effect of one PAID link: mark paid → apply the business effect → confirmation email +
// conflict notification (both best-effort). Idempotent. Returns the per-link result object.
// `emitPluginEvent` is injectable like every other dep; by default the webhook, the on-demand poll
// and the cron all announce a freshly converted reservation to the plugins (Google pushes it at
// once — specs/plugins/plugins-phase-1-sdk.md rule 9).
// `retiredReason` books a withdrawn link instead (cancelled → paid, only while it still carries that reason).
// `quietOnConflict`: a booking that lands in date conflict sends the guest no confirmation.
async function processPaidLink({ database, devisModel, paymentLinksModel, link, paidPayment, sendConfirmation, checkConflict, notifyConflict, notifyPaidAfterCancel, notifyPaymentReceived, sendBalanceReceived, recordPayment, emitPluginEvent = pluginHost.emit, retiredReason = null, quietOnConflict = false, provider = null }) {
  const p = paidPayment || {};
  // markPaid is atomic (UPDATE … WHERE status='open') and reports whether THIS call flipped the link.
  // The webhook, the on-demand /status poll and the cron can all observe the same paid link at once;
  // only the caller that actually flips it runs the effect + confirmation email, so the guest never
  // gets a duplicate email and the admin never gets a duplicate conflict alert.
  const paidAt = p.paidAt || new Date().toISOString();
  // The flip and its effect commit together: an exception in the booking rolls the link back to `open`, so the next
  // poll retries it instead of leaving a `paid` link no pass looks at again. Synchronous only: no provider call, no mail.
  const booked = database.transaction(() => {
    const { flipped } = retiredReason
      ? paymentLinksModel.markRetiredLinkPaid(link.id, { providerPaymentId: p.paymentId || null, paidAt, reason: retiredReason })
      : paymentLinksModel.markPaid(link.id, { providerPaymentId: p.paymentId || null, paidAt });
    if (!flipped) return null;
    // The day the guest paid, as the provider says, in Paris time — not the day we noticed.
    const paidDate = require('../../reservations/utils/stayPaymentRecorder').paidDayOf(p.paidAt);
    // A full link paid while the acompte was collected another way: the acompte part is paid twice.
    const rebooked = bookIfAmountChanged({ database, link, paidDate, recordPayment });
    // A devis link on a re-priced stay is compared with the stay by applyPaidEffect (rule 41).
    const found = rebooked ? null : fullAfterDeposit(database, link, paidDate);
    const afterDeposit = found && !found.mismatch ? found : null;
    if (afterDeposit) (recordPayment || recordOn(database))({ reservationId: afterDeposit.stayId, bucket: 'balance', paidDate });
    const effect = rebooked
      || (afterDeposit && afterDeposit.sameDay
        ? { effect: 'settled-elsewhere', reservationId: afterDeposit.stayId, conflict: false }
        : afterDeposit
          ? doublePaymentEffect(afterDeposit.duplicateCents, { reservationId: afterDeposit.stayId, conflict: false })
          : applyPaidEffect({ database, devisModel, link, checkConflict, paidDate, paidAt, recordPayment }));
    return { paidDate, effect };
  })();
  if (!booked) {
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', effect: 'already-processed' };
  }
  const { paidDate, effect } = booked;
  // The link that just paid settles its bucket: every other open link of it is retired now, not at the next poll.
  if (typeof paymentLinksModel.retireSettled === 'function') {
    const retiredSiblings = paymentLinksModel.retireSettled();
    if (provider) {
      deactivateSiblingsAtOnce({
        retired: retiredSiblings, paidLink: link, provider, database, devisModel, paymentLinksModel, recordPayment, checkConflict, notifyConflict, sendConfirmation, notifyPaidAfterCancel, emitPluginEvent,
      });
    }
  }
  if (effect.effect === 'double-payment') {
    // Two live links of one devis both paid: the second money is a refund, kept on the fiche's history.
    if (effect.duplicateLink) {
      recordRefundOwed(database, effect.reservationId, link, effect.duplicateCents);
      if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { doublePaid: true, ...(effect.duplicateCents != null ? duplicatePayment(effect.duplicateCents) : {}) }); } catch { /* best effort */ } }
      return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid-after-cancel', ...effect };
    }
    // The bucket was settled another way. Settled the very day of the payment (or after), it is the same
    // money ticked by hand; settled on an earlier day, it may be a second one (ledger rule 24).
    const settledOn = typeof paymentLinksModel.settledBucketDateOf === 'function' ? paymentLinksModel.settledBucketDateOf(link) : null;
    if (settledOn && paidDate && (settledOn < paidDate || atArrival(paymentLinksModel, link))) {
      if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { settledOn }); } catch { /* best effort */ } }
      return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid-after-settled', settledOn, ...effect };
    }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...effect, effect: 'settled-elsewhere' };
  }
  if (effect.amountMismatch && effect.amountMismatch.balanceCents != null && !effect.amountMismatch.excessCents) {
    if (effect.justConverted) emitPluginEvent('reservation.created', { reservationId: effect.reservationId });
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, alertOptions(effect.amountMismatch, !effect.closed)); } catch { /* best effort */ } }
  } else if (effect.amountMismatch) {
    if (effect.justConverted) emitPluginEvent('reservation.created', { reservationId: effect.reservationId });
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, alertOptions(effect.amountMismatch, false)); } catch { /* best effort */ } }
    if (effect.conflict && notifyConflict) { try { await notifyConflict(effect.reservationId); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...effect };
  }
  // Rule 41 of the outside-visit spec — money received beyond what the document asks (a line offered or removed since, a cancelled document) is booked in full,
  // owed back, and the admin is told.
  if (effect.effect === 'standalone-sale-refund-owed') {
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { standaloneSale: { surplusCents: effect.surplusCents, cancelled: effect.cancelled } }); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...effect };
  }
  if (effect.effect === 'reservation-cancelled' || effect.effect === 'installment-unallocated' || effect.effect === 'installment-double-payment'
    || effect.effect === 'basket-unallocated' || effect.effect === 'devis-repriced') {
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...effect };
  }
  // specs/payments/payment-link-lifecycle.md rule 3 — the stay row is gone: the money stays on the link, nothing is
  // booked or confirmed, the admin refunds it.
  if (effect.effect === 'no-reservation') {
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, orphanAlert(p, paidAt)); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...effect };
  }

  // Devis→reservation conversion is the only paid effect that changes the calendar event set
  // (deposit/balance flags are not event-visible fields).
  if (effect.effect === 'converted' && effect.reservationId) {
    emitPluginEvent('reservation.created', { reservationId: effect.reservationId });
  }

  // specs/payments/online-payment-notices.md rules 1-4, 7 — an ordinary payment is announced; every case above that needs
  // action has already told the operator in its own words, and a payment booked for a withdrawn link has its own alert.
  // Whether the link closes the balance is read now, before any await: a concurrent webhook and poll on two last
  // échéances must not both see the plan closed.
  const announce = ANNOUNCED_EFFECTS.has(effect.effect) && !effect.amountMismatch && !effect.closed && !retiredReason;
  const closesBalance = announce && Boolean(sendBalanceReceived) && require('./paymentsReceived').closesTheBalance(database, link);

  if (CONFIRMING_TYPES.has(link.type) && CONFIRMING_EFFECTS.has(effect.effect)) {
    const confirmedId = effect.reservationId || link.reservationId;
    // Never awaited (stay-invoices rule 12): the confirmation may wait for the stay's invoice, and neither the guest's return page nor the provider's webhook waits for a mail.
    if (sendConfirmation && !(quietOnConflict && effect.conflict) && !effect.closed) Promise.resolve().then(() => sendConfirmation(confirmedId)).catch(() => { /* logged inside the sender */ });
    // Rule 55 (R10-1) — paid for closed nights: the admin moves or refunds it. A withdrawn link booked late is told by
    // its own caller (bookWithdrawnPaid, bookDatesTakenPaid).
    if (effect.closed && !retiredReason && notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { nightsUnavailable: 'closed', livePayment: true }); } catch { /* best effort */ } }
    if (effect.conflict && notifyConflict) { try { await notifyConflict(confirmedId); } catch (e) { /* best effort */ } }
  }
  // Fired last and never awaited: a slow push or SMTP must not hold the guest's return page, the confirmation or the conflict alert.
  if (announce) {
    const quiet = (what) => (err) => console.warn(`[payments] ${what} failed:`, (err && err.message) || err); // eslint-disable-line no-console
    if (notifyPaymentReceived) Promise.resolve().then(() => notifyPaymentReceived(link)).catch(quiet('payment notice'));
    if (closesBalance) Promise.resolve().then(() => sendBalanceReceived(effect.reservationId || link.reservationId)).catch(quiet('balance receipt'));
  }
  return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...effect };
}

// specs/plugins/plugins-phase-3a-online-payment.md rule 8 — the links GuestFlow abandoned but could not
// deactivate. A paid one is never recorded on the stay (it was cancelled or replaced) — except a link
// retired for an amount change, booked at its amount (specs/payments/reservation-payment-ledger.md rule 31): the admin is told,
// the payment's id stays on the row for the refund. Returns the per-link results, and whether a rate
// limit stopped the retries.
// A run for the same scope (all links, or one `only`) is shared; runs of different scopes are chained, never
// concurrent and never answered with another scope's result.
const retryState = new WeakMap();
function retryPendingCancellations(deps) {
  let state = retryState.get(deps.paymentLinksModel);
  if (!state) { state = { tail: Promise.resolve(), running: new Map() }; retryState.set(deps.paymentLinksModel, state); }
  const scope = deps.only == null ? 'all' : String(deps.only);
  if (state.running.has(scope)) return state.running.get(scope);
  const run = state.tail.then(() => retryPendingCancellationsOnce(deps)).finally(() => state.running.delete(scope));
  state.running.set(scope, run);
  state.tail = run.catch(() => {});
  return run;
}

async function retryPendingCancellationsOnce({ only = null, paymentLinksModel, provider, notifyPaidAfterCancel, notifyPaymentReceived, sendBalanceReceived, database, devisModel, recordPayment, checkConflict, notifyConflict, sendConfirmation, emitPluginEvent, logger = console, now = new Date() }) {
  const results = [];
  for (const link of paymentLinksModel.listRemoteCancelPending().filter((l) => only == null || Number(l.id) === Number(only))) {
    if (link.provider !== provider.id || !link.providerLinkId) continue;
    if (link.status === 'expired') {
      const outcome = await deactivateThenRead({ link, provider, paymentLinksModel, now, database, devisModel, sendConfirmation, checkConflict, notifyConflict, notifyPaidAfterCancel, notifyPaymentReceived, sendBalanceReceived, recordPayment, emitPluginEvent });
      results.push(outcome.result);
      if (outcome.rateLimited) return { results, stoppedBy: 'rate-limit' };
      continue;
    }
    try {
      const pay = await provider.getPayment(link.providerLinkId, { origin: 'cancel-link' });
      // specs/payments/payment-link-lifecycle.md rule 3 — checked before every reason's branch: with no stay row
      // there is nothing to settle, book or convert, whatever the link was withdrawn for.
      const orphan = stayIsMissing(database, link);
      // A link of an outside sale withdrawn then paid anyway is booked on its document, in full (outside-visit rule 41).
      if (pay.paid && link.saleRef) {
        results.push(await processPaidLink({ database, devisModel, paymentLinksModel, link, paidPayment: pay, notifyPaidAfterCancel, retiredReason: link.cancelReason }));
        continue;
      }
      if (pay.paid && orphan) {
        const paidAt = pay.paidAt || new Date().toISOString();
        paymentLinksModel.clearRemoteCancelPending(link.id, { providerPaymentId: pay.paymentId || null, paidAt });
        if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, orphanAlert(pay, paidAt)); } catch { /* best effort */ } }
        results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid-after-cancel', effect: 'no-reservation' });
        continue;
      }
      if (pay.paid && link.cancelReason === 'settled') {
        results.push(await settleRetiredPaidLink({ paymentLinksModel, notifyPaidAfterCancel, database, devisModel, recordPayment, link, pay }));
        continue;
      }
      if (pay.paid && link.cancelReason === 'amount-changed' && database) {
        const book = link.type === 'installment' ? bookInstallmentPaidAfterAmountChange : bookAmountChangedPaidLink;
        results.push(await book({ paymentLinksModel, notifyPaidAfterCancel, database, devisModel, recordPayment, checkConflict, notifyConflict, emitPluginEvent, link, pay }));
        continue;
      }
      // specs/payments/payment-link-lifecycle.md rule 42 — a link withdrawn by hand while the provider could not be read,
      // paid before that withdrawal, is the guest's money for the stay: booked as the connected path books it.
      // Re-review of #902 (R1): nights closed since the withdrawal (rule 55) or taken by another stay are booked
      // like rule 33's — the money recorded, no guest confirmation, the admin told to move or refund.
      if (pay.paid && link.cancelReason === LINK_REASONS.OPERATOR && paidBeforeWithdrawal(link, pay)) {
        results.push(await bookWithdrawnPaid({ database, devisModel, paymentLinksModel, link, pay, sendConfirmation, checkConflict, notifyConflict, notifyPaidAfterCancel, recordPayment, emitPluginEvent }));
        continue;
      }
      // specs/payments/payment-link-lifecycle.md rule 33 — a link withdrawn because its dates were taken, paid before its
      // deactivation: the money is the stay's, recorded on the fiche in date conflict, without a confirmation.
      if (pay.paid && link.cancelReason === LINK_REASONS.DATES_TAKEN) {
        results.push(await bookDatesTakenPaid({ database, devisModel, paymentLinksModel, link, pay, checkConflict, notifyConflict, notifyPaidAfterCancel, recordPayment, emitPluginEvent }));
        continue;
      }
      if (pay.paid) {
        paymentLinksModel.clearRemoteCancelPending(link.id, { providerPaymentId: pay.paymentId || null, paidAt: pay.paidAt || new Date().toISOString() });
        if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link); } catch { /* best effort */ } }
        results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid-after-cancel' });
        continue;
      }
      await provider.cancelLink(link.providerLinkId);
      paymentLinksModel.clearRemoteCancelPending(link.id);
      owePaymentReadAfterDeactivation({ paymentLinksModel, link, now });
      // Rule 5 — the outcome of each orphan withdrawn at the upgrade is logged.
      if (orphan) logger.log(`[payments] orphan link #${link.id} deactivated at ${link.provider}`);
      results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'deactivated' });
    } catch (err) {
      if (await require('./paymentLinkDeactivation').alreadyInactive(provider, link.providerLinkId)) {
        paymentLinksModel.clearRemoteCancelPending(link.id);
        owePaymentReadAfterDeactivation({ paymentLinksModel, link, now });
        if (stayIsMissing(database, link)) logger.log(`[payments] orphan link #${link.id} already inactive at ${link.provider}`);
        results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'already-inactive' });
        continue;
      }
      results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'deactivation-pending', error: String((err && err.message) || err) });
      if (err && err.code === 'RATE_LIMITED') return { results, stoppedBy: 'rate-limit' };
    }
  }
  return { results, stoppedBy: null };
}

// specs/payments/payment-link-lifecycle.md rule 64 (review of #912, M1) — the guest of a link withdrawn for taken dates is told
// « rien ne vous a été prélevé » (rule 43). The read before the deactivation cannot say it, nor can a deactivation found
// already done without any read: that link owes rule 19's last look, and the notice waits for its answer.
function owePaymentReadAfterDeactivation({ paymentLinksModel, link, now }) {
  if (link.status !== 'cancelled' || link.cancelReason !== LINK_REASONS.DATES_TAKEN) return;
  paymentLinksModel.setLastLook(link.id, require('./paymentLinkLifecycle').lastLookAfter(now));
}

// specs/payments/payment-link-lifecycle.md rules 42 and 56 — a link withdrawn by hand booked as the stay's money (`cancelled →
// paid`): by the poll when paid before its withdrawal, or by the operator's « Enregistrer sur le séjour ». Nights
// closed since (rule 55) or taken by another stay get no guest confirmation and the « déplacer ou rembourser » alert.
async function bookWithdrawnPaid({ database, link, pay, sendConfirmation, notifyPaidAfterCancel, ...effect }) {
  // Final check of #902 (M1) — decided before the booking, on the stay the link answers for (a fiche included).
  const before = unavailableNights(database, link.reservationId, { checkConflict: effect.checkConflict });
  const outcome = await processPaidLink({
    ...effect, database, link, paidPayment: pay, notifyPaidAfterCancel,
    sendConfirmation: before ? null : sendConfirmation, quietOnConflict: true, retiredReason: LINK_REASONS.OPERATOR,
  });
  const unavailable = outcome.effect === 'already-processed' ? null : before || (outcome.conflict ? 'taken' : null);
  if (unavailable && notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { nightsUnavailable: unavailable }); } catch { /* best effort */ } }
  return outcome;
}

// Rule 33 (decided 2026-10-30, §9 Q5) — `cancelled → paid`, then the effect of a live payment of that link (a devis
// is converted with `allowConflict`, a reservation records the bucket). The stay the link answers for is stamped
// `bookingConflictAt` while another stay still holds its nights; the guest gets no confirmation; the admin is told
// to move the stay or refund it, with the stay that took the dates.
async function bookDatesTakenPaid({ database, link, pay, notifyPaidAfterCancel, notifyConflict, checkConflict, ...effect }) {
  if (require('./withdrawnPayments').planHoldsBucketPayment(database, link)) {
    return holdPaidBesidePlan({ database, link, pay, notifyPaidAfterCancel, paymentLinksModel: effect.paymentLinksModel });
  }
  const outcome = await processPaidLink({
    ...effect, database, link, paidPayment: pay, checkConflict, notifyConflict, notifyPaidAfterCancel,
    sendConfirmation: null, quietOnConflict: true, retiredReason: LINK_REASONS.DATES_TAKEN,
  });
  if (outcome.effect === 'already-processed' || outcome.effect === 'reservation-cancelled') return outcome;
  const { answeringStay, heldOverlaps, stayRefs } = require('../../reservations/utils/datesTaken');
  const found = answeringStay(database, link.reservationId);
  if (!found) return outcome;
  const conflict = Boolean(outcome.conflict) || flagConflictIfAny({ database, checkConflict, reservationId: found.stay.id });
  if (conflict && !outcome.conflict && notifyConflict) { try { await notifyConflict(found.stay.id); } catch { /* best effort */ } }
  const [holder] = heldOverlaps(database, { ...found.stay, excludeIds: [found.row.id, found.stay.id] });
  const [takenBy] = holder ? stayRefs(database, [holder], String(found.stay.startDate || '').slice(0, 4)) : [];
  // Review of #916 (2) — the « dates déjà prises » alert only while they are: once the nights are free again (rule 58's
  // read, « Enregistrer sur le séjour » after the plan's deletion) there is nothing to move or refund.
  if ((conflict || holder) && notifyPaidAfterCancel) {
    try { await notifyPaidAfterCancel(link, { nightsUnavailable: 'taken', datesTaken: true, ...(takenBy ? { takenBy: takenBy.label } : {}) }); } catch { /* best effort */ }
  }
  return { ...outcome, datesTaken: true, conflict };
}

// specs/payments/payment-link-lifecycle.md rule 63, reading of 2026-11-01 (audit R11 N1 / M1) — beside an installment plan the
// only payment that can arrive is an échéance. An acompte / solde / séjour payment found on a link withdrawn for taken
// dates is never booked on the buckets: it stays on the link (`paidAt`, payment id), a payment to settle (rule 56) that
// the plan's ledger offers to refund only (`INSTALLMENT_PLAN_IN_PLACE`); the admin is told once.
async function holdPaidBesidePlan({ database, link, pay, notifyPaidAfterCancel, paymentLinksModel }) {
  const held = paymentLinksModel.holdPaidBesidePlan(link.id, { providerPaymentId: pay.paymentId || null, paidAt: pay.paidAt || new Date().toISOString() });
  if (!held) return linkResult(link, { status: 'paid-after-cancel', effect: 'already-processed' });
  // Rule 32 (review of #916, 3) — the held `paidAt` is the stay's money (rule 31): the stay holds its nights from now on.
  const { answeringStay, withdrawForStay } = require('../../reservations/utils/datesTaken');
  const found = answeringStay(database, link.reservationId);
  if (found) withdrawForStay(database, found.stay.id);
  if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { installmentPlan: true }); } catch { /* best effort */ } }
  return linkResult(link, { status: 'paid-after-cancel', effect: 'installment-plan-in-place', reservationId: link.reservationId });
}

// Rule 56 — « Enregistrer sur le séjour » of a payment to settle: the late booking of the reason it was withdrawn for.
function bookLateWithdrawnPaid({ link, ...deps }) {
  return link.cancelReason === LINK_REASONS.DATES_TAKEN ? bookDatesTakenPaid({ ...deps, link }) : bookWithdrawnPaid({ ...deps, link });
}

// A withdrawal by hand ends the link at its moment (`expiresAt`); a payment with no known date is not before it.
function paidBeforeWithdrawal(link, pay) {
  const paidMs = Date.parse(String((pay && pay.paidAt) || ''));
  const endMs = Date.parse(String(link.expiresAt || ''));
  return paidMs > 0 && endMs > 0 && paidMs <= endMs;
}

const linkResult = (link, extra) => ({ id: link.id, reservationId: link.reservationId, type: link.type, ...extra });
const errorText = (err) => String((err && err.message) || err);

// specs/payments/payment-link-lifecycle.md rule 18 — a LAPSED link is deactivated first and its payment read after,
// so no payment can start after the read: paid → booked like any payment of the stay (rule 14); not paid →
// the deactivation is done and one last look is due in an hour (rule 19). A refused deactivation (other than
// a rate limit) still reads the payment: a provider refuses to deactivate a link already paid, and that
// payment must be booked; unpaid, the marker stays for the next pass.
async function deactivateThenRead({ link, provider, paymentLinksModel, now, ...effect }) {
  let refused = null;
  try {
    await provider.cancelLink(link.providerLinkId);
  } catch (err) {
    // A rate limit is not asked about again (rule 21): the pass stops here.
    if (err && err.code === 'RATE_LIMITED') return { result: linkResult(link, { status: 'deactivation-pending', error: errorText(err) }), rateLimited: true };
    if (!(await require('./paymentLinkDeactivation').alreadyInactive(provider, link.providerLinkId))) refused = err;
  }
  let pay;
  try {
    pay = await provider.getPayment(link.providerLinkId, { origin: 'lapsed-link' });
  } catch (err) {
    return { result: linkResult(link, { status: 'deactivation-pending', error: errorText(refused || err) }), rateLimited: Boolean(err && err.code === 'RATE_LIMITED') };
  }
  if (pay.paid) return { result: await processPaidLink({ ...effect, paymentLinksModel, link, paidPayment: pay }) };
  if (refused) return { result: linkResult(link, { status: 'deactivation-pending', error: errorText(refused) }) };
  paymentLinksModel.clearRemoteCancelPending(link.id);
  paymentLinksModel.setLastLook(link.id, require('./paymentLinkLifecycle').lastLookAfter(now));
  return { result: linkResult(link, { status: 'deactivated' }) };
}

// Rule 19 — the one last read of a lapsed link, for a payment the provider completed after the read of rule
// 18 (a 3-D Secure step in flight at the deactivation). Paid → booked (rule 14); either way, never again. A link
// withdrawn for taken dates (rule 64): paid → rule 33; a payment in flight → read again at the next pass; unpaid →
// stamped `unpaidReadAt`, which the guest notice waits for. Still in flight 24 h after the withdrawal: no more reads,
// closed for the notice, `notifyPaymentInFlight(link)` once (re-review of #912, R1).
async function runLastLooks({ database, paymentLinksModel, provider, now, ...effect }) {
  const results = [];
  for (const link of require('./paymentLinkLifecycle').listLastLookDue(database, { now })) {
    if (link.provider !== provider.id || !link.providerLinkId) continue;
    if (!paymentLinksModel.claimLastLook(link.id)) continue;
    const datesTaken = link.status === 'cancelled' && link.cancelReason === LINK_REASONS.DATES_TAKEN;
    try {
      const pay = await provider.getPayment(link.providerLinkId, { origin: 'last-look' });
      const inFlight = datesTaken && paymentMayBeInFlight(pay);
      if (pay.paid && datesTaken) {
        results.push(await bookDatesTakenPaid({ ...effect, database, paymentLinksModel, link, pay }));
      } else if (pay.paid) {
        results.push(await processPaidLink({ ...effect, database, paymentLinksModel, link, paidPayment: pay }));
      } else if (inFlight && inFlightPastLimit(paymentLinksModel, link, now)) {
        // Re-review of #912 (R1) — no endless reads: the link is closed for the notice, the operator checks by hand.
        paymentLinksModel.stopInFlightRead(link.id, now);
        if (effect.notifyPaymentInFlight && paymentLinksModel.claimDeactivationAlert(link.id, now)) {
          try { await effect.notifyPaymentInFlight(link); } catch { /* best effort */ }
        }
        results.push(linkResult(link, { status: link.status, effect: 'last-look', pending: true, closed: 'payment-in-flight' }));
      } else if (inFlight) {
        // Rule 64 — a payment still in flight may complete: the read stays owed, and so does the notice.
        paymentLinksModel.setLastLook(link.id, now);
        results.push(linkResult(link, { status: link.status, effect: 'last-look', pending: true }));
      } else {
        if (datesTaken) paymentLinksModel.markUnpaidRead(link.id, now);
        results.push(linkResult(link, { status: link.status, effect: 'last-look' }));
      }
    } catch (err) {
      // Not read: the look stays owed, for the next pass.
      paymentLinksModel.setLastLook(link.id, now);
      results.push(linkResult(link, { status: 'error', effect: 'last-look', error: errorText(err) }));
      if (err && err.code === 'RATE_LIMITED') return { results, stoppedBy: 'rate-limit' };
    }
  }
  return { results, stoppedBy: null };
}

// Rule 64, reading of 2026-11-01 (audit R11-E1) — fails closed: an unpaid answer that does not say `pending` (a
// boolean) cannot tell the guest « rien ne vous a été prélevé ». Online-payment 1.5.0 answers without it, and still loads.
function paymentMayBeInFlight(pay) {
  return !pay.paid && pay.pending !== false;
}

function inFlightPastLimit(paymentLinksModel, link, now) {
  const { DATES_TAKEN_READ_LIMIT_HOURS } = require('../../../shared/paymentLinks');
  const sinceMs = paymentLinksModel.withdrawnAtMs(link.id);
  return sinceMs != null && now.getTime() - sinceMs >= DATES_TAKEN_READ_LIMIT_HOURS * 60 * 60 * 1000;
}

// Rule 20 — a lapsed link whose deactivation has kept failing for 24 hours: one notification per link.
async function alertStuckDeactivations({ paymentLinksModel, pending, now, notifyDeactivationStuck, providerLabel }) {
  if (typeof notifyDeactivationStuck !== 'function') return;
  const { parseTimestampMs } = require('../models/paymentLinksModel');
  const { DEACTIVATION_ALERT_AFTER_HOURS } = require('../../../shared/paymentLinks');
  const limitMs = now.getTime() - DEACTIVATION_ALERT_AFTER_HOURS * 60 * 60 * 1000;
  for (const result of pending.filter((r) => r.status === 'deactivation-pending')) {
    const link = paymentLinksModel.findById(result.id);
    if (!link || link.status !== 'expired' || !link.remoteCancelPendingAt) continue;
    const sinceMs = parseTimestampMs(link.remoteCancelPendingAt);
    if (sinceMs == null || sinceMs > limitMs) continue;
    if (!paymentLinksModel.claimDeactivationAlert(link.id, now)) continue;
    try { await notifyDeactivationStuck(link, { providerLabel }); } catch { /* best effort */ }
  }
}

/**
 * specs/payments/payment-link-lifecycle.md rule 16 — the lifecycle pass: the links whose time is up leave `open` in
 * the database (no provider call), then the provider is asked only about the links that owe something —
 * a deactivation (rule 18, with the existing retries of plugins-phase-3a rule 8) or a last look (rule 19).
 * Run at the start of every poll pass and by the plugin's `payment-link-lifecycle` job. A rate limit stops
 * it; the rest waits for the next run.
 * @returns {Promise<{ moved: object[], results: object[], stoppedBy: string|null }>}
 */
async function runLinkLifecycle({ database, paymentLinksModel, provider, now = new Date(), notifyDeactivationStuck, ...effect }) {
  const moved = require('./paymentLinkLifecycle').retireLapsedAndWithdrawn(database, { now, paymentLinksModel });
  const movedResults = moved
    .filter((link) => !link.providerLinkId)
    .map((link) => linkResult(link, { status: link.status, effect: 'retired-locally', reason: link.cancelReason }));
  const pending = await retryPendingCancellations({ ...effect, database, paymentLinksModel, provider, now });
  await alertStuckDeactivations({ paymentLinksModel, pending: pending.results, now, notifyDeactivationStuck, providerLabel: provider.label || 'le prestataire de paiement' });
  if (pending.stoppedBy) return { moved, results: [...movedResults, ...pending.results], stoppedBy: pending.stoppedBy };
  const looks = await runLastLooks({ ...effect, database, paymentLinksModel, provider, now });
  return { moved, results: [...movedResults, ...pending.results, ...looks.results], stoppedBy: looks.stoppedBy };
}

// specs/plugins/plugins-phase-3a-online-payment.md rule 24 — a link retired by rule 23 and found paid. Most of
// the time it is the very payment the operator saw arrive and ticked by hand before the webhook did:
// the link becomes `paid` and the bucket goes through the idempotent recorder (already paid → nothing).
// Only a bucket recorded paid on an EARLIER day than this payment points to a second payment: then the
// link keeps its payment id for a possible refund and the admin is asked to check.
async function settleRetiredPaidLink({ paymentLinksModel, notifyPaidAfterCancel, database, devisModel, recordPayment, link, pay }) {
  const { paidDayOf } = require('../../reservations/utils/stayPaymentRecorder');
  const paidAt = pay.paidAt || new Date().toISOString();
  const paidDay = paidDayOf(paidAt);
  const settledOn = paymentLinksModel.settledBucketDateOf(link);
  if (settledOn && paidDay && (settledOn < paidDay || atArrival(paymentLinksModel, link))) {
    paymentLinksModel.clearRemoteCancelPending(link.id, { providerPaymentId: pay.paymentId || null, paidAt });
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { settledOn }); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid-after-settled', settledOn };
  }
  paymentLinksModel.markRetiredLinkPaid(link.id, { providerPaymentId: pay.paymentId || null, paidAt });
  if (!database) return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', effect: 'settled-elsewhere' };
  // A full link retired because the acompte was paid, paid anyway: the acompte part is paid twice, the
  // rest is the solde (same as a live second link, see applyPaidEffect).
  const duplicate = fullAfterDeposit(database, link, paidDay);
  if (duplicate && duplicate.mismatch) {
    const booked = bookPaidAfterAmountChange({ database, recordPayment: recordPayment || recordOn(database) }, link, { paidDay });
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, alertOptions(duplicate.mismatch, false)); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...booked, amountMismatch: duplicate.mismatch };
  }
  if (duplicate && duplicate.sameDay) {
    (recordPayment || recordOn(database))({ reservationId: duplicate.stayId, bucket: 'balance', paidDate: paidDay });
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', effect: 'settled-elsewhere' };
  }
  if (duplicate) {
    (recordPayment || recordOn(database))({ reservationId: duplicate.stayId, bucket: 'balance', paidDate: paidDay });
    recordRefundOwed(database, duplicate.stayId, link, duplicate.duplicateCents);
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { doublePaid: true, ...duplicatePayment(duplicate.duplicateCents) }); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid-after-cancel', ...doublePaymentEffect(duplicate.duplicateCents) };
  }
  const effect = applyPaidEffect({ database, devisModel, link, paidDate: paidDay, recordPayment: recordPayment || recordOn(database), settledAlready: true });
  if (effect.effect === 'double-payment' && effect.duplicateLink) {
    recordRefundOwed(database, effect.reservationId, link, effect.duplicateCents);
    if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link, { doublePaid: true, ...(effect.duplicateCents != null ? duplicatePayment(effect.duplicateCents) : {}) }); } catch { /* best effort */ } }
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid-after-cancel', ...effect };
  }
  if ((effect.effect === 'reservation-cancelled' || effect.effect === 'installment-unallocated') && notifyPaidAfterCancel) {
    try { await notifyPaidAfterCancel(link); } catch { /* best effort */ }
  }
  return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'paid', ...effect };
}

// specs/payments/reservation-payment-ledger.md rule 31 (§9 Q3) — a link the fiche retired because its amount
// changed, paid anyway. The money is real: it lands on the fiche at the link's amount (the acompte
// becomes that amount and the solde absorbs the rest; the solde is recorded at it; the complement is
// recorded and its ledger row warns). The link becomes `paid` and the admin is told, as for every paid
// retired link. If the bucket was meanwhile perceived another way it is a double payment: nothing is
// recorded, the link keeps its payment id for the refund — the behaviour of rule 8.
async function bookAmountChangedPaidLink({ paymentLinksModel, notifyPaidAfterCancel, database, devisModel, recordPayment, checkConflict, notifyConflict, emitPluginEvent = pluginHost.emit, link, pay }) {
  const { paidDayOf } = require('../../reservations/utils/stayPaymentRecorder');
  const paidAt = pay.paidAt || new Date().toISOString();
  if (!paymentLinksModel.claimRemoteCancelPending(link.id)) {
    return { id: link.id, reservationId: link.reservationId, type: link.type, status: 'already-processed', effect: 'claimed-elsewhere' };
  }
  try {
    return await bookClaimedAmountChangedLink({ paymentLinksModel, notifyPaidAfterCancel, database, devisModel, recordPayment, checkConflict, notifyConflict, emitPluginEvent, link, pay, paidAt, paidDayOf });
  } catch (err) {
    paymentLinksModel.restoreRemoteCancelPending(link.id);
    throw err;
  }
}

async function bookClaimedAmountChangedLink({ paymentLinksModel, notifyPaidAfterCancel, database, devisModel, recordPayment, checkConflict, notifyConflict, emitPluginEvent, link, pay, paidAt, paidDayOf }) {
  // A link retired from a devis the guest paid before it was deactivated: the money is real, so the devis
  // becomes the stay first (the payment is what confirms it) and the link is booked at what was received.
  const stay = paymentPollRunnerModel.findReservationsById(database, Number(link.reservationId));
  let converted = null;
  if (stay && stay.kind === 'devis' && !stay.convertedReservationId && devisModel && typeof devisModel.convertToReservation === 'function') {
    const conv = devisModel.convertToReservation(link.reservationId, { allowConflict: true });
    if (conv && !conv.error && conv.data) converted = conv.data.reservationId;
  }
  // What the stay asks, read before the booking rewrites it: the alert states the real direction.
  const target = converted
    ? paymentPollRunnerModel.findReservationsById(database, Number(converted))
    : (stay && stay.kind === 'devis' && stay.convertedReservationId
      ? paymentPollRunnerModel.findReservationsById(database, Number(stay.convertedReservationId)) : stay);
  const mismatch = target && target.kind === 'reservation' && ['deposit', 'balance', 'full'].includes(String(link.type))
    ? mismatchOf(link, target, database, paidDayOf(paidAt)) : null;
  const booked = bookPaidAfterAmountChange(
    { database, recordPayment: recordPayment || recordOn(database) },
    link,
    { paidDay: paidDayOf(paidAt) },
  );
  const unbooked = ['double-payment', 'no-reservation', 'not-a-reservation', 'noop'].includes(booked.effect);
  if (unbooked) {
    paymentLinksModel.clearRemoteCancelPending(link.id, { providerPaymentId: pay.paymentId || null, paidAt });
  } else {
    paymentLinksModel.markRetiredLinkPaid(link.id, { providerPaymentId: pay.paymentId || null, paidAt, reason: 'amount-changed' });
  }
  if (converted) {
    emitPluginEvent('reservation.created', { reservationId: converted });
    const conflict = flagConflictIfAny({ database, checkConflict, reservationId: converted });
    if (conflict && notifyConflict) { try { await notifyConflict(converted); } catch { /* best effort */ } }
  }
  if (notifyPaidAfterCancel) {
    const options = booked.effect === 'no-reservation' ? orphanAlert(pay, paidAt) : (mismatch && !unbooked ? alertOptions(mismatch, false) : {});
    try { await notifyPaidAfterCancel(link, options); } catch { /* best effort */ }
  }
  return { id: link.id, reservationId: link.reservationId, type: link.type, status: unbooked ? 'paid-after-cancel' : 'paid', ...booked };
}

// specs/payments/direct-installments.md rule 17 — the same for an installment: the link retired for an amount change
// was paid at its old amount. The money is real, so the installment takes that amount (pinned) and the
// others rebalance; an installment paid meanwhile another way makes it a double payment (nothing recorded,
// the payment id stays on the row for the refund).
async function bookInstallmentPaidAfterAmountChange({ paymentLinksModel, notifyPaidAfterCancel, database, link, pay }) {
  const { paidDayOf } = require('../../reservations/utils/stayPaymentRecorder');
  const { recordInstallmentPayment } = require('./installmentPayment');
  const { emit } = pluginHost;
  const paidAt = pay.paidAt || new Date().toISOString();
  const booked = recordInstallmentPayment({ db: database, emit }, {
    installmentId: link.installmentId, paidDate: paidDayOf(paidAt), method: 'link', amountCents: link.amountCents,
  });
  if (booked.flipped) paymentLinksModel.markRetiredLinkPaid(link.id, { providerPaymentId: pay.paymentId || null, paidAt, reason: 'amount-changed' });
  else paymentLinksModel.clearRemoteCancelPending(link.id, { providerPaymentId: pay.paymentId || null, paidAt });
  if (notifyPaidAfterCancel) { try { await notifyPaidAfterCancel(link); } catch { /* best effort */ } }
  const effect = booked.flipped ? 'installment-booked' : (booked.found ? 'double-payment' : 'installment-unallocated');
  return { id: link.id, reservationId: link.reservationId, type: link.type, status: booked.flipped ? 'paid' : 'paid-after-cancel', effect };
}

// One pass (specs/payments/payment-polling-fair-use.md): the lifecycle pass first (specs/payments/payment-link-lifecycle.md
// rule 16: links whose time is up leave `open` without a provider call, then the owed deactivations and
// last looks), then check only the open links the decaying cadence says are due (`force` = a human asked,
// every open link). A rate limit that survives the client's back-off stops the pass: the links not yet
// examined wait for the next tick instead of being requested into a `429`.
async function runPaymentPoll({ database, paymentLinksModel, provider, devisModel, sendConfirmation, checkConflict, notifyConflict, notifyPaidAfterCancel, notifyPaymentReceived, sendBalanceReceived, notifyDeactivationStuck, notifyPaymentInFlight, recordPayment, force = false, now = new Date() }) {
  // specs/plugins/plugins-phase-3a-online-payment.md rule 23 — a link whose bucket was settled another way
  // leaves the polling list and joins the owed deactivations retried just below.
  const settled = typeof paymentLinksModel.retireSettled === 'function' ? paymentLinksModel.retireSettled() : [];
  const lifecycle = await runLinkLifecycle({ database, paymentLinksModel, provider, now, devisModel, sendConfirmation, checkConflict, notifyConflict, notifyPaidAfterCancel, notifyPaymentReceived, sendBalanceReceived, notifyDeactivationStuck, notifyPaymentInFlight, recordPayment });
  const retired = lifecycle.moved.length;
  const results = [
    ...settled.filter((link) => !link.providerLinkId).map((link) => ({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'settled', effect: 'retired-locally' })),
    ...lifecycle.results,
  ];
  if (lifecycle.stoppedBy) return { checked: 0, paid: 0, retired, settled: settled.length, stoppedBy: lifecycle.stoppedBy, results };
  const pollable = paymentLinksModel.listPollable({ now, force }).filter((link) => (link.provider || provider.id) === provider.id);
  let checked = 0;
  let stoppedBy = null;

  for (const polled of pollable) {
    // A payment earlier in this pass may have retired it: the retry of owed deactivations owns it now.
    const link = paymentLinksModel.findById(polled.id);
    if (!link || link.status !== 'open') continue;
    checked += 1;
    if (!link.providerLinkId) { results.push({ id: link.id, status: 'skipped-no-remote-id' }); continue; }
    try {
      // Stamped with the pass start, not the call time, so the hourly tier fires every 4th tick
      // instead of drifting to the 5th.
      paymentLinksModel.touchPolled(link.id, now);
      // Authoritative "paid" signal = the provider's payment record for the link.
      const pay = await provider.getPayment(link.providerLinkId, { origin: 'poll' });
      if (pay.paid) {
        const res = await processPaidLink({ database, devisModel, paymentLinksModel, link, paidPayment: pay, sendConfirmation, checkConflict, notifyConflict, notifyPaidAfterCancel, notifyPaymentReceived, sendBalanceReceived, recordPayment, provider });
        results.push(res);
        continue;
      }
      // With a known expiry the status call buys nothing: retireExpired closes the link on time.
      if (paymentLinksModel.hasKnownExpiry(link)) {
        results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'open' });
        continue;
      }
      // Not paid → only a terminal expired/cancelled link status changes our record; else stays open.
      const remote = await provider.getLinkStatus(link.providerLinkId);
      if (remote === 'expired' || remote === 'cancelled') {
        paymentLinksModel.updateStatus(link.id, remote);
        results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: remote });
      } else {
        results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'open' });
      }
    } catch (err) {
      results.push({ id: link.id, reservationId: link.reservationId, type: link.type, status: 'error', error: String(err && err.message || err) });
      if (err && err.code === 'RATE_LIMITED') { stoppedBy = 'rate-limit'; break; }
    }
  }

  return { checked, paid: results.filter((r) => r.status === 'paid').length, retired, settled: settled.length, stoppedBy, results };
}

module.exports = { runPaymentPoll, runLinkLifecycle, runLastLooks, processPaidLink, applyPaidEffect, retryPendingCancellations, bookWithdrawnPaid, bookDatesTakenPaid, bookLateWithdrawnPaid, recordRefundOwed };
