/**
 * Overpayment judgement of a stay: what a lowered or cancelled obligation leaves over, and the stored overpayment a fiche carries.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const db = require('../../../database');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const { quoteStoredReservation } = require('../utils/storedReservationQuote');
const paidLineJudgment = paymentsPort.paidLineJudgment;
const cashNoteExcessCents = (...args) => financePort.cashNoteExcess.cashNoteExcessCents(...args);
const reservationsModel = require('../models/reservationsModel');
const quotePostProcessors = require('../../catalogue/utils/quotePostProcessors');
const { toCents } = require('../../../shared/money');
const { overpayment, overpaymentLinesOf, cashPartOf } = require('../../pricing/utils/pricing/refunds/overpayment');
const { owedOnLineLowered } = require('../../pricing/utils/pricing/refunds/owed');
const overpaymentContext = (...args) => financePort.refundInputModel.overpaymentContext(...args);
const postesLeft = (...args) => financePort.refundInputModel.postesLeft(...args);
const { readSplitReceived } = require('../../pricing/utils/splitReceived');
const { readComplementPaidSplit } = require('../utils/complementPaidSplit');
const { formatCurrency } = require('../../pricing/utils/devisHelpers');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const model = reservationsModel;

// specs/payments/reservation-refunds.md rule 34 — a save that brings the stay below what the guest already paid
// on the acompte and the solde is a trop-perçu: refused with its amount (409 `OVERPAID`) until the
// operator confirms (`forceOverpayment`), so the money received and the sale never diverge silently.
// A stay already over-collected can still be saved for anything else: only a save that ADDS to the
// trop-perçu is stopped.
function overpaymentIntroducedBy(reservationId, quote, overrides = {}) {
  const row = model.getRow(reservationId);
  if (!row) return null;
  // The stay as stored, re-priced: what it already held in excess before this save, and the drift between that price and
  // the posted fiche's (rule 76: the excess is the stored one plus what this edit adds).
  let replay = null;
  try {
    const stored = quoteStoredReservation(db, row, overrides);
    replay = stored && !stored.error ? stored : null;
  } catch {
    replay = null;
  }
  const received = readSplitReceived(db, reservationId);
  const autoComplementCents = replay ? Math.round(Number(replay.complementRoutedAmount || 0) * 100) : 0;
  const before = tropPercuCents(reservationId, { autoComplementCents }) / 100;
  const after = tropPercuCents(reservationId, {
    autoComplementCents, engineDriftCents: replay ? totalCentsOf(replay) - totalCentsOf(quote) : 0,
  }, 'asSaved') / 100;
  if (after <= before + 0.01) return null;
  const cashCents = cashNoteExcessCents(db, reservationId, { quote });
  const overpaymentMethod = refundMeansOf(row, round2(quote.complementCollectedExcessTtc), after, cashCents);
  const overpaymentLines = overpaymentLinesOf({
    row, capturedByPoste: model.capturedScheduleContribsByPoste(reservationId), quote, overpaymentTtc: after, received, complementCaptured: complementCapturedOf(row),
    // Computed before the write: the stored lines are still the ones the complement collected.
    complementLeft: Number(quote.complementCollectedExcessTtc) > 0 ? complementLeftOf(reservationId, quote, row) : {},
    leftover: leftOfStayOf(reservationId, row, quote),
  });
  const overpaymentCash = overpaymentMethod ? null : cashPartOf(overpaymentLines, after, cashCents);
  return {
    error: `Trop-perçu : ${formatCurrency(after)} déjà encaissés au-delà du nouveau total.`,
    code: 'OVERPAID',
    overpaymentTtc: after,
    overpaymentMethod,
    overpaymentLines,
    ...(overpaymentCash ? { overpaymentCash } : {}),
  };
}
// The live trop-perçu of the fiche being edited (rule 34): the preview re-priced with the payment state
// the save would use (the stored flags), against the stored payments. Returns the amount and its split
// by poste (rule 35), each poste carrying what it collected and what the save would now make it cost —
// the figures the fiche shows beside the alert, since its summary keeps a frozen tax the save recomputes.
function liveOverpayment(reservationId, engineInput) {
  const none = { overpaymentTtc: 0, overpaymentLines: [] };
  const row = model.getRow(reservationId);
  if (!row) return none;
  const depositDisabled = Boolean(engineInput.depositDisabled);
  const savedInput = {
    ...engineInput,
    depositPaid: depositDisabled ? false : Number(row.depositPaid || 0) === 1,
    balancePaid: Number(row.balancePaid || 0) === 1,
    complementPaid: Number(row.complementPaid || 0) === 1,
    // Rule 36 — the save prices a paid acompte or solde on its stored amount: so does this preview.
    ...(Number(row.depositPaid || 0) === 1 && !depositDisabled ? { depositAmount: row.depositAmount } : {}),
    ...(Number(row.balancePaid || 0) === 1 ? { balanceAmount: row.balanceAmount } : {}),
    // A collected complement stays at what was collected (frozen-complement-trusts-client rules 1-2): the
    // engine reads the excess it now holds from that amount.
    ...(Number(row.complementPaid || 0) === 1 ? { complementAmount: row.complementAmount } : {}),
    // The save prices the tax unpinned (performUpdate passes no freeze): mirror it, or the preview
    // would announce no trop-perçu where the save refuses one.
    freezeTouristTax: false,
  };
  const asSaved = quotePostProcessors.applySync({
    engineInput: savedInput, quote: calculateReservationQuote(savedInput), calculate: calculateReservationQuote,
  });
  if (!asSaved || asSaved.error) return none;
  // The posted fiche priced by today's engine counts the drift since the stay was sold as excess: report the stored figure,
  // plus only what this edit adds on top of what the stored stay already held (rule 9).
  let replayQuote = null;
  try {
    replayQuote = quoteStoredReservation(db, row);
  } catch {
    replayQuote = null;
  }
  const replay = replayQuote && !replayQuote.error ? replayQuote : null;
  const reported = tropPercuCents(reservationId, {
    autoComplementCents: replay ? Math.round(Number(replay.complementRoutedAmount || 0) * 100) : 0,
    engineDriftCents: replay ? totalCentsOf(replay) - totalCentsOf(asSaved) : 0,
  }, 'asSaved') / 100;
  // Loop t7 UI7-1 — the open obligation on a lowered paid line is owed whatever the draft types elsewhere: the dirty fiche
  // keeps the floor the stored one reads (storedOverpayment), or a platform stay's « Trop-perçu » vanishes until the save.
  // Loop t7 N7-1 — the floor is the part of it the save keeps (`syncLoweredObligations`: min(held, excess)): the note money no line claims.
  // A draft that absorbs a confirmed trop-perçu (the discount taken back) shows what the save leaves, not the obligation it closes.
  const keptOwed = Math.min(openLoweredCents(reservationId), paidLineJudgment.noteExcessCents(db, reservationId));
  const floored = Math.max(Math.round(reported * 100), keptOwed) / 100;
  return overpaymentResultOf(reservationId, row, asSaved, floored);
}
// The trop-perçu of a stay in cents through the one formula (rule 76); a stay the loader cannot read holds none.
function tropPercuCents(reservationId, context, basis = 'stored') {
  const ctx = overpaymentContext(db, reservationId, context);
  return ctx ? overpayment(ctx, { basis }).cents : 0;
}
// What a priced stay costs, in cents: its price and its tourist tax (the line totals of rule 74).
function totalCentsOf(quote) {
  return Math.round(Number(quote.finalPrice || 0) * 100) + Math.round(Number(quote.touristTaxTotal || 0) * 100);
}
// What the stored arrival complement carries on each poste beyond what the stay's complement now carries:
// the lines an edit took out of it (bed linen, a tourist tax that fell).
function complementLeftOf(reservationId, quote, row = model.getRow(reservationId)) {
  const stored = { options: 0, resources: 0, touristTax: 0 };
  const live = { options: 0, resources: 0, touristTax: 0 };
  const key = { option: 'options', resource: 'resources', tax: 'touristTax' };
  for (const line of model.buildArrivalComplementDetail(reservationId).detail || []) if (key[line.kind]) stored[key[line.kind]] += Number(line.amount || 0);
  for (const line of quote.complementDetailLines || []) if (key[line.kind]) live[key[line.kind]] += Number(line.amount || 0);
  const left = Object.fromEntries(Object.keys(stored).map((poste) => [poste, round2(Math.max(0, stored[poste] - live[poste]))]));
  // Rule 74: what the complement collected on a line beyond what the stay now carries on it, read from the lines it named and
  // its frozen split (a line the save took out is in the split, not in the stored lines any more).
  if (Number(row && row.complementPaid || 0) === 1) {
    const collected = postesLeft(db, reservationId, { scope: 'complement', quote });
    left.options = Math.max(left.options, collected.options);
    left.resources = Math.max(left.resources, collected.resources);
    if (Boolean(quote.touristTaxInComplement || quote.touristTaxCollectedOnArrival)) left.touristTax = Math.max(left.touristTax, collected.touristTax);
  }
  return left;
}
// The means a refund of this excess defaults to. Money a complement took « caisse interne » is off the books:
// the refund of its excess goes back the same way, so nothing is booked in the accounts (Adrien, 2026-10-29);
// the operator can change it.
// Loop t6 B6-2 — the same for a note paid in cash whose line was since offered, discounted or lowered (`cashNoteCents`, rule 104).
function refundMeansOf(row, complementExcess, overpaymentTtc, cashNoteCents = 0) {
  if (complementExcess > 0 && Number(row.complementPaidCash || 0) === 1 && overpaymentTtc <= complementExcess) return 'internal';
  return overpaymentTtc > 0 && Math.round(overpaymentTtc * 100) <= cashNoteCents ? 'internal' : null;
}
// The trop-perçu `overpaymentTtc` of a stay, with its refund means and its split by poste, the quote being
// the stay as it would be saved (or as it is stored).
// Loop t7 B7-3 (rule 112) — `overpaymentCash`, when cash notes took only part of it: that part is proposed « caisse interne », the rest after.
// Loop t9 B9-2 — what a direct stay's collected arrival complement collected per poste (its frozen split), in euros; null when not collected,
// adjusted (no split) or on a platform stay (its complement is a claim, `leftOfStayOf`).
function complementCapturedOf(row) {
  if (!row || !isDirectChannel(row.platform)) return null;
  if (Number(row.complementPaid || 0) !== 1 && Number(row.complementPaidCash || 0) !== 1) return null;
  const split = readComplementPaidSplit(row);
  if (!split) return null;
  return {
    accommodation: Number(split.accommodationCents || 0) / 100, options: Number(split.optionsCents || 0) / 100,
    resources: Number(split.resourcesCents || 0) / 100, touristTax: Number(split.taxCents || 0) / 100,
  };
}
function overpaymentResultOf(reservationId, row, quote, overpaymentTtc, { storedOnly = false } = {}) {
  const complementExcess = round2(quote.complementCollectedExcessTtc);
  const cashCents = overpaymentTtc > 0 ? cashNoteExcessCents(db, reservationId) : 0;
  const overpaymentMethod = refundMeansOf(row, complementExcess, overpaymentTtc, cashCents);
  const overpaymentLines = overpaymentLinesOf({
    row, capturedByPoste: model.capturedScheduleContribsByPoste(reservationId), quote, overpaymentTtc, received: readSplitReceived(db, reservationId),
    complementCaptured: complementCapturedOf(row),
    complementLeft: complementExcess > 0 && overpaymentTtc > 0 ? complementLeftOf(reservationId, quote, row) : {},
    leftover: overpaymentTtc > 0 ? leftOfStayOf(reservationId, row, quote, { storedOnly }) : {},
  });
  const overpaymentCash = overpaymentMethod ? null : cashPartOf(overpaymentLines, overpaymentTtc, cashCents);
  return { overpaymentTtc, overpaymentMethod, overpaymentLines, ...(overpaymentCash ? { overpaymentCash } : {}) };
}
// Rule 113 (loop t8 UI8-2) — the paid-line judgment's trop-perçu (a platform stay, whose formula does not see note money) with its lines,
// means and cash part, read from the stay the write left: the same split the ledger row's `refundPrefill` serves once it is confirmed.
function judgedOverpaymentOf(reservationId, quote, overpaymentTtc) {
  const row = model.getRow(reservationId);
  let stored = null;
  try {
    stored = quoteStoredReservation(db, row);
  } catch {
    stored = null;
  }
  const { overpaymentMethod, overpaymentLines, overpaymentCash } = overpaymentResultOf(
    reservationId, row, stored && !stored.error ? stored : quote, overpaymentTtc, { storedOnly: true },
  );
  return { overpaymentMethod, overpaymentLines, ...(overpaymentCash ? { overpaymentCash } : {}) };
}
// What left the stay since its money was collected, per poste (rule 74): each line against what the payments named on it, the
// quote being the stay as a save would store it. A stored stay is read against its own lines only: today's engine may price a
// line differently without any edit, which is no excess.
function leftOfStayOf(reservationId, row, quote, { storedOnly = false } = {}) {
  const left = postesLeft(db, reservationId, { scope: 'schedule', quote: storedOnly ? null : quote });
  // Loop t8 B8-5 — a platform stay's collected arrival complement is the establishment's money (`platformComplementClaims`): a line it
  // collected and that now charges less leaves that money on the line's poste, so its refund reverses the account the complement booked.
  if (!paidLineJudgment.platformComplementClaims(row)) return left;
  const complement = postesLeft(db, reservationId, { scope: 'complement', quote: storedOnly ? null : quote });
  return Object.fromEntries(Object.entries(left).map(([poste, euros]) => [poste, round2(euros + Number(complement[poste] || 0))]));
}
// Rule 23 — what the operator confirmed owing back when a paid line went down is held in the register of obligations, at the
// trop-perçu the save left (more only when this save is the confirmed one; a save that shrank it shrinks the obligation).
function syncLoweredObligations(reservationId, quote, { confirmed, lineDiscounts = null }) {
  const obligations = financePort.refundObligationsModel;
  if (!obligations.ready()) return;
  const row = model.getRow(reservationId);
  if (!row) return;
  // Loop t5 A5-1 — the note money no line claims any more is the establishment's own receipt, on a platform stay too: it stays owed.
  const excess = Math.max(
    tropPercuCents(reservationId, { autoComplementCents: Math.round(Number(quote.complementRoutedAmount || 0) * 100) }),
    paidLineJudgment.noteExcessCents(db, reservationId, lineDiscounts),
  );
  const held = obligations.openAmountFor(reservationId, 'lineLowered');
  const { owedCents } = owedOnLineLowered({ overpaymentCents: excess, alreadyOwedCents: held });
  // Loop t5 S5-2 — a confirmed save that SHRANK the excess shrinks the obligation too: what stays owed is never above what was received beyond the total.
  obligations.trimLowered(reservationId, Math.min(held, excess) + (confirmed ? owedCents : 0));
}
// What the register still holds as owed on lowered paid lines (rule 23): money the fiche shows and refunds even when the stay's
// trop-perçu reads 0 (a platform stay whose establishment-collected note no line claims any more, loop t5 A5-1 / t6 UI6-5).
function openLoweredCents(reservationId) {
  const obligations = financePort.refundObligationsModel;
  return obligations.ready() ? obligations.openAmountFor(reservationId, 'lineLowered') : 0;
}
// The same, for a fiche read from the database (a locked fiche shows the stored ledger): measured against the STORED price and
// what was collected (rule 8), the engine only splitting it by poste.
function storedOverpayment(reservationId) {
  const row = model.getRow(reservationId);
  if (!row || row.kind !== 'reservation') return null;
  const quote = quoteStoredReservation(db, row);
  if (!quote || quote.error) return null;
  // Loop t6 UI6-5 — the larger of the trop-perçu and the open obligation: the same money when both exist (rule 23).
  const stored = Math.max(
    tropPercuCents(reservationId, { autoComplementCents: Math.round(Number(quote.complementRoutedAmount || 0) * 100) }),
    openLoweredCents(reservationId),
  );
  return overpaymentResultOf(reservationId, row, quote, stored / 100, { storedOnly: true });
}
// Rule 122 (loop t9 S9-2) — what the engine's open arrival complement (before its note credit) holds above the stored one, in cents: `engine` is
// the base row of a sale or the run's own quote. The engine's credit on the complement is held by the stored stay except the part owed back
// beyond what the engine itself leaves unabsorbed (the notes' part and the stay's own credit of rule 121 alike); a stored complement equal to the engine's once that held credit is taken off is the
// engine's (a stay it reproduces): nothing above. Otherwise the stored complement holds none of the credit — it sits in the remainder, the
// solde, or is owed — and the whole gap is unstored. 0 on a collected or adjusted complement, whose credit the engine never takes.
function complementCreditPhantomCents(stored, engine, owedCents) {
  if (!stored || !engine || Number(stored.complementPaid || 0) === 1 || stored.complementAmountOverride != null) return 0;
  const cuts = engine.noteCreditCuts || {};
  const cut = toCents(cuts.complementAmount);
  const pre = toCents(engine.complementAmountAuto ?? engine.complementAmount) + cut;
  const held = Math.max(0, cut - Math.max(0, (Number(owedCents) || 0) - toCents(cuts.unabsorbed) - toCents(cuts.stayUnabsorbed)));
  const kept = toCents(stored.complementAmount);
  return kept === pre - held ? 0 : Math.max(0, pre - kept);
}

module.exports = { complementCreditPhantomCents, complementLeftOf, judgedOverpaymentOf, liveOverpayment, overpaymentIntroducedBy, storedOverpayment, syncLoweredObligations };
