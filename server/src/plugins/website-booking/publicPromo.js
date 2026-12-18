/**
 * The optional `promoCode` of the public quote and booking request (specs/site/promo-codes.md rules 5-8, 12, SDK 2.78.0). This plugin knows nothing of the codes: it asks the core
 * module `promoCodes` to judge the typed code on the stay's discountable base, and fills the stay's own discount line (`stayDiscountMode/Value/Label`) with the answer — the same
 * base, VAT split, tourist-tax effect, PDF line and accounting as the operator's discount (devis-discount-line.md). Priced here and held by nothing: the request holds.
 */

const sdk = require('../sdk');

const promoCodes = sdk.coreModule('promoCodes');

const KIND = 'lodging';
const MAX_TYPED = 60;

/** The request's `promoCode`: the typed text, or null when absent, empty or not text (a number or an object is no code). */
function read(body) {
  const typed = body && body.promoCode;
  if (typeof typed !== 'string') return null;
  const code = typed.trim();
  return code ? code.slice(0, MAX_TYPED) : null;
}

/**
 * → the stay discount a judged answer asks of the engine: a percentage as typed, an amount already capped at the base (rule 8). An amount that takes the whole base
 * is kept as 100 %: the stay stays free when the operator later edits the fiche, where a stored amount above a smaller base would be refused.
 */
const discountOf = (answer, baseCents = null) => {
  if (answer.mode === 'percent') return { mode: 'percent', value: answer.value, label: answer.label };
  if (baseCents !== null && answer.discountCents >= baseCents) return { mode: 'percent', value: 100, label: answer.label };
  return { mode: 'amount', value: answer.discountCents / 100, label: answer.label };
};

/**
 * The code, judged on this stay now. `engineInput` is the validated stay (with the insurance price a plugin set, when there is one); `buildEngineQuote` the engine.
 * → `{ none: true }` (no code typed, or a base with nothing to discount), `{ answer }` (judged: `ok` or a refusal), or `{ answer, stayDiscount }` with the discount line to price with.
 */
function judge({
  code, engineInput, buildEngineQuote, visitor, lang,
}) {
  if (!code) return { none: true };
  // The discountable base is the engine's own (rule 2 of the discount line): read from a probe that discounts everything.
  const probe = buildEngineQuote({ ...engineInput, stayDiscount: { mode: 'percent', value: 100 } });
  const baseCents = probe && probe.stayDiscount ? Math.round(Number(probe.stayDiscount.base) * 100) : 0;
  const answer = promoCodes.judge({
    kind: KIND, itemIds: [engineInput.propertyId], code, baseCents, visitor, lang,
  });
  if (answer.none) return { answer: promoCodes.unavailable(lang) };
  if (!answer.ok || !(answer.discountCents > 0)) return { answer };
  return { answer, stayDiscount: discountOf(answer, baseCents), baseCents };
}

/** Rule 9 — a public devis nobody touched and nobody paid gives its use back after this long (the gift vouchers' own 72 h hold: a plugin imports no other plugin). */
const UNTOUCHED_HOLD_MS = 72 * 60 * 60 * 1000;

/** `operatorTouched` (publicBookingRequestController, rule 21): the operator did anything with the devis `r` — a status other than draft, an opening, an edit, a guest e-mail. */
const OPERATOR_TOUCHED_SQL = `CASE WHEN COALESCE(r.devisStatus, 'draft') <> 'draft'
                  OR r.operatorSeenAt IS NOT NULL
                  OR EXISTS (SELECT 1 FROM read_reservation_history h WHERE h.reservationId = r.id
                              AND h.eventType NOT IN ('create', 'public_update', 'public_message', 'terms_accepted'))
                  OR EXISTS (SELECT 1 FROM read_email_log l WHERE l.reservationId = r.id
                              AND l.templateId NOT IN (SELECT id FROM read_email_templates WHERE stableKey = 'site_quote'))
                THEN 1 ELSE 0 END`;

/**
 * Rule 9 — whether the devis behind `lodging:<id>` still holds its use on `today`: gone, or past its validity and not converted, it does not; neither does an untouched, unpaid
 * public devis more than `UNTOUCHED_HOLD_MS` after its creation (`nowMs`): unpaid quotes cannot keep a limited code out of reach until they expire.
 */
function stillHeld(db, ref, today, nowMs = Date.now()) {
  const row = db.prepare(`SELECT r.devisStatus, r.convertedReservationId, r.validUntil, r.createdAt, r.requestOrigin, ${OPERATOR_TOUCHED_SQL} AS operatorTouched,
                                 EXISTS (SELECT 1 FROM read_payment_links p WHERE p.reservationId = r.id AND p.status = 'paid') AS paid
                            FROM read_reservations r WHERE r.id = ?`).get(Number(String(ref).replace(/^lodging:/, '')));
  if (!row) return false;
  if (row.convertedReservationId || row.devisStatus === 'converted') return true;
  const untouchedUnpaid = row.requestOrigin === 'public' && !Number(row.operatorTouched) && !Number(row.paid);
  if (untouchedUnpaid && Date.parse(`${row.createdAt.replace(' ', 'T')}Z`) + UNTOUCHED_HOLD_MS <= nowMs) return false;
  if (!row.validUntil) return true;
  return String(row.validUntil).slice(0, 10) >= today;
}

/** The page's block: `promo` on a code that applies, `promoRefusal` on one that does not. */
function projection(judged) {
  if (!judged.answer) return {};
  const promo = promoCodes.projectionOf(judged.answer);
  const refusal = promoCodes.refusalOf(judged.answer);
  return { ...(promo ? { promo } : {}), ...(refusal ? { promoRefusal: refusal } : {}) };
}

module.exports = {
  KIND, read, judge, projection, discountOf, stillHeld, OPERATOR_TOUCHED_SQL,
};
