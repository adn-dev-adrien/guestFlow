/**
 * Merged « complément de fin de séjour » — specs/sas/defer-arrival-complement-to-checkout.md §3.2.
 *
 * When the operator settles the arrival complement with « En fin de séjour » on the check-in recap,
 * the reservation carries `complementDeferredToCheckout = 1`. From that moment there is only ONE
 * collection left, at the door: the (unpaid) arrival complement + whatever the departure SAS bills.
 * This builder produces the single block every operator-facing view renders — one detail list, one
 * total, one paid state.
 *
 * The two DB buckets stay separate on purpose (§3.2 rule 9): the pricing engine keeps recomputing
 * `complementAmount`, the tourist tax keeps its 46710000 routing and the end-of-stay complement its
 * 70600010 line. The merge is a presentation + collection contract, never a data move.
 */

// Label of the cleaning line the departure SAS bills when the end-of-stay cleaning was not done.
// Shared by the client (preview line) and the server guard that drops it when the cleaning is
// already sold (§3.1 rule 3).
const END_OF_STAY_CLEANING_LABEL = 'Ménage de fin de séjour';

const {
  flag, complementSettled, endOfStaySettled, endOfStaySettledApart, isComplementDeferred, mergedEndOfStayAmount, markCarriesEndOfStay,
} = require('../../pricing/utils/pricing/settlement');

const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { isOfferableGapLine, isTaxLine, TAX_DUE_REASON } = require('./offeredGaps');
const { keyedEndOfStayLines, endOfStayCollected } = require('./endOfStayOffers');
const { realOfStoredLine } = require('./departureSasPlan');

function parseDetail(detail) {
  if (Array.isArray(detail)) return detail;
  if (!detail) return [];
  try {
    const parsed = JSON.parse(detail);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}


/**
 * Rule 25 (audit R29-RES-L1) — the 409 answered to an end-of-stay mark (books or caisse) sent without the arrival
 * complement while the merged card holds both and its arrival part is due, or null. Collected alone, the end of stay and a
 * complement marked later the same day would read as settled together, and the merged card's « Annuler » would clear both.
 * @param {object} row      the stored reservation row.
 * @param {object} body     the PATCH body, flags already normalised to booleans.
 */
function endOfStayAloneRefusal(row, body) {
  const b = body || {};
  if (b.endOfStayComplementPaid !== true && b.endOfStayComplementPaidCash !== true) return null;
  if (complementSettled(row) || b.complementPaid === true || b.complementPaidCash === true || !markCarriesEndOfStay(row)) return null;
  return { status: 409, body: { error: END_OF_STAY_WITH_ARRIVAL_COMPLEMENT_MESSAGE, code: END_OF_STAY_WITH_ARRIVAL_COMPLEMENT } };
}

// Rule 23 (audit R28 verification N2) — the deferral is never switched on over an end of stay already collected.
const DEFERRAL_END_OF_STAY_SETTLED = 'DEFERRAL_END_OF_STAY_SETTLED';
const DEFERRAL_END_OF_STAY_SETTLED_MESSAGE = 'Complément de fin de séjour déjà encaissé.';
const END_OF_STAY_WITH_ARRIVAL_COMPLEMENT = 'END_OF_STAY_WITH_ARRIVAL_COMPLEMENT';
const END_OF_STAY_WITH_ARRIVAL_COMPLEMENT_MESSAGE = 'Complément de fin de séjour : à percevoir avec le complément d’arrivée.';

/**
 * Rule 23 — the 409 answered to a switch of `complementDeferredToCheckout` from 0 to 1 while the end of stay is settled
 * (books or caisse interne), or null. A collection made apart and a complement marked the same day would otherwise read
 * as settled together (rule 22, V1 reading), and the merged card's « Annuler » would clear both. Sent back unchanged,
 * switched off, or with the end of stay due, it passes.
 * @param {object} row       the stored reservation row.
 * @param {boolean} deferred the marker asked for.
 */
function deferralRefusal(row, deferred) {
  if (!deferred || flag(row && row.complementDeferredToCheckout) || !endOfStaySettled(row)) return null;
  return { status: 409, body: { error: DEFERRAL_END_OF_STAY_SETTLED_MESSAGE, code: DEFERRAL_END_OF_STAY_SETTLED } };
}

// specs/sas/adjustable-complement-amounts.md §3.6 rule 34 — a complement made of accommodation alone has nothing to break down.
const ACCOMMODATION_ONLY_REASON = 'Ce complément ne contient que de l\'hébergement. Pour le réduire, utilisez « Prix hébergement ajusté ».';

/**
 * The words that disable the adjustment field, or '' (rule 34). `adjustment` is the stored floor and tax (`complementAdjustmentOf`).
 * @param {{ adjusted: boolean, autoAmount: number, adjustment: { floor?: number, tax?: number }|null }} args
 */
function adjustDisabledReasonOf({ adjusted, autoAmount, adjustment }) {
  const a = adjustment || {};
  return !adjusted && autoAmount > 0 && Number(a.tax || 0) === 0 && Number(a.floor || 0) >= autoAmount - 0.005 ? ACCOMMODATION_ONLY_REASON : '';
}

/**
 * specs/payments/refund-and-complement-math-on-the-server.md rule 12 — the arrival adjustment a TYPED total stands for. On the merged card
 * (`deferred`) the operator types the total, the floor and the typed amount are read with the end of stay, and what is stored is the
 * arrival part, never under 0; on the arrival card alone it is the typed amount, never under the floor.
 */
function arrivalOverrideFromTyped({ typed, floor, endOfStayAmount, deferred }) {
  if (!deferred) return round2(Math.max(Number(floor || 0), Number(typed)));
  const eos = Number(endOfStayAmount || 0);
  return Math.max(0, round2(Math.max(round2(Number(floor || 0) + eos), Number(typed)) - eos));
}

/**
 * @param {object} reservation      row/payload carrying the complement columns.
 * @param {object} arrivalDetail    `{ amount, paid, detail[] }` from `buildArrivalComplementDetail`.
 * @param {{ arrivalAuto: number, adjustment: object|null, override: number|string|null }} [card]  what the card draws besides the
 *   amounts (rule 9): the arrival auto amount, the stored floor, the adjustment of the draft. Absent: the card fields are left out.
 * @returns {{ deferred: boolean, amount: number, arrivalAmount: number, endOfStayAmount: number,
 *            paid: boolean, paidCash: boolean, paidDate: string|null, lines: object[] }}
 */
function buildCheckoutComplement(reservation, arrivalDetail, card = null) {
  const r = reservation || {};
  // specs/sas/offer-whole-complement.md rule 13 — the arrival lines the operator may offer: gap lines of an unpaid arrival complement (the added people's by their removal).
  const offerableArrival = Number(r.complementPaid || 0) !== 1 && Boolean(card);
  const offeredKeys = new Set((card && card.offeredGapKeys) || []);
  const arrivalAmount = round2(arrivalDetail ? arrivalDetail.amount : r.complementAmount);
  // Deferred while the arrival complement is still to collect, or both were settled by the merged card's one
  // collection; paid apart, the two collections happened at two moments and keep their own cards (§3.2 edge cases).
  const deferred = isComplementDeferred(r, arrivalAmount);
  // Rule 22 — an end of stay settled apart is not part of the merged collection.
  const endOfStayAmount = deferred ? mergedEndOfStayAmount(r) : round2(r.endOfStayComplementAmount);
  const endOfStayLines = deferred && endOfStaySettledApart(r) ? [] : parseDetail(r.endOfStayComplementDetail);

  const lines = [
    ...((arrivalDetail && arrivalDetail.detail) || []).map((l) => ({
      label: l.label,
      qty: Number(l.qty || 1),
      unitPrice: round2(l.unitPrice),
      amount: offerableArrival && isOfferableGapLine(l) && offeredKeys.has(l.key) ? 0 : round2(l.amount),
      ...(offerableArrival && isOfferableGapLine(l) && offeredKeys.has(l.key) ? { originalAmount: round2(l.amount) } : {}),
      // specs/sas/arrival-complement-gap-lines.md — the gap lines keep their arithmetic on the merged card.
      ...(l.detail ? { kind: l.kind, detail: l.detail } : {}),
      ...(offerableArrival && isOfferableGapLine(l) ? { key: l.key, offerable: true, offered: offeredKeys.has(l.key), ...(l.addedGuests ? { addedGuests: true } : {}) } : {}),
      ...(offerableArrival && !isOfferableGapLine(l) && isTaxLine(l) ? { reason: TAX_DUE_REASON } : {}),
      origin: 'arrival',
    })),
    // The added people already taken off the form: their lines stay in the card, offered, so the gesture can be undone.
    ...((card && card.removedGuestLines) || []).map((l) => ({
      label: l.label, qty: Number(l.qty || 1), unitPrice: round2(l.unitPrice), amount: 0, originalAmount: round2(l.amount), ...(l.detail ? { kind: l.kind, detail: l.detail } : {}),
      key: l.key, offerable: true, offered: true, addedGuests: true, origin: 'arrival',
    })),
    ...endOfStayLines.map((l) => ({
      label: l.label,
      qty: Number(l.qty || 1),
      unitPrice: round2(l.unitPrice != null ? l.unitPrice : l.amount),
      amount: round2(l.amount),
      // Rule 13 — a stored line the departure SAS wrote is offerable here too, until the end of stay is collected (rule 4).
      ...(l.lineKey && card && !endOfStayCollected(r)
        ? { key: l.lineKey, offerable: true, offered: Number(l.offered || 0) === 1, ...(Number(l.offered || 0) === 1 ? { originalAmount: realOfStoredLine(l) } : {}) } : {}),
      origin: 'endOfStay',
    })),
  ].filter((l) => l.amount > 0 || l.offered === true);

  const adjusted = Boolean(card) && card.override !== '' && card.override != null;
  return {
    deferred,
    // Rule 9 — the merged card's figures: the auto amount, the floor and the adjusted total all read the end of stay too.
    ...(card ? {
      autoAmount: round2(Number(card.arrivalAuto || 0) + endOfStayAmount),
      floor: round2(Number((card.adjustment || {}).floor || 0) + endOfStayAmount),
      overrideTotal: adjusted ? round2(Number(card.override) + endOfStayAmount) : null,
      adjustDisabledReason: adjustDisabledReasonOf({ adjusted, autoAmount: Number(card.arrivalAuto || 0), adjustment: card.adjustment }),
    } : {}),
    amount: round2(arrivalAmount + endOfStayAmount),
    arrivalAmount,
    endOfStayAmount,
    // Fully collected only when BOTH buckets are settled (a zero bucket is trivially settled).
    paid: (arrivalAmount === 0 || Number(r.complementPaid || 0) === 1)
      && (endOfStayAmount === 0 || Number(r.endOfStayComplementPaid || 0) === 1),
    paidCash: Number(r.complementPaidCash || 0) === 1 || Number(r.endOfStayComplementPaidCash || 0) === 1,
    paidDate: r.complementPaidDate || r.endOfStayComplementPaidDate || null,
    lines,
  };
}

/**
 * The end-of-stay lines of the live quote: the stored detail without its mid-stay extras, plus the engine's recomputed ones.
 * Rule 13 — a stored line carries the key the departure SAS issues for it, and its offered state (`offered`, `originalAmount`).
 */
function liveEndOfStayLines(row, quote) {
  const stored = parseDetail(row && row.endOfStayComplementDetail);
  const keys = new Map(keyedEndOfStayLines(stored).map(({ line, key }) => [line, key]));
  return [
    ...stored.filter((l) => l && l.source !== 'midStayExtra').map((l) => (keys.has(l) ? {
      ...l, lineKey: keys.get(l), key: keys.get(l), offerable: !endOfStayCollected(row), offered: Number(l.offered || 0) === 1, ...(Number(l.offered || 0) === 1 ? { originalAmount: realOfStoredLine(l) } : {}),
    } : l)),
    ...((quote && quote.midStayExtrasLines) || []),
  ];
}

/**
 * Same block, built from the LIVE quote instead of the stored row —
 * specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 7bis.
 *
 * The stored block goes stale the moment the operator edits an option: the summary panel follows the
 * quote while the merged card kept showing the last save (« repas : 100 € » under a live total of
 * 158,05 € — Adrien, 2026-08-23). The controller therefore rebuilds the block from the fresh quote on
 * every calculate-price: amounts and arrival detail from the engine, end-of-stay lines from the
 * SAS-owned stored lines plus the engine's recomputed mid-stay lines, payment flags from the row
 * (they are persisted immediately by the fiche's buttons, so the row is current).
 *
 * @param {object} params.row   stored reservation row (payment flags + deferral marker + stored detail).
 * @param {object} params.quote fresh engine quote (`complementAmount`, `complementDetailLines`,
 *                              `endOfStayComplementTotal`, `midStayExtrasLines`).
 */
function buildLiveCheckoutComplement({ row, quote, adjustment = null, override = null, offeredGapKeys = [], removedGuestLines = [] } = {}) {
  const r = row || {};
  const q = quote || {};
  const endOfStayLines = liveEndOfStayLines(r, q);
  return buildCheckoutComplement(
    {
      ...r,
      endOfStayComplementAmount: q.endOfStayComplementTotal,
      endOfStayComplementDetail: endOfStayLines,
    },
    { amount: q.complementAmount, paid: r.complementPaid, detail: q.complementDetailLines || [] },
    {
      arrivalAuto: q.complementAmountAuto, adjustment, override, offeredGapKeys, removedGuestLines,
    },
  );
}

module.exports = {
  buildCheckoutComplement, buildLiveCheckoutComplement, liveEndOfStayLines, adjustDisabledReasonOf, arrivalOverrideFromTyped, isComplementDeferred, mergedEndOfStayAmount, markCarriesEndOfStay,
  endOfStaySettledApart, deferralRefusal, endOfStayAloneRefusal,
  DEFERRAL_END_OF_STAY_SETTLED, DEFERRAL_END_OF_STAY_SETTLED_MESSAGE,
  END_OF_STAY_WITH_ARRIVAL_COMPLEMENT, END_OF_STAY_WITH_ARRIVAL_COMPLEMENT_MESSAGE,
  END_OF_STAY_CLEANING_LABEL,
};
