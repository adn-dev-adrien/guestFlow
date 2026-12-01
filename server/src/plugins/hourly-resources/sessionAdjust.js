/**
 * The adjusted price of a session, as the fiche's Finance states it (specs/resources/outside-booking-fiche-page.md rule 27): the server's gross price, the operator's « Prix ajusté » or
 * « Réduction (%) », and the ledger's per-bucket « Montant ajusté » (rule 37). Pure, in integer cents — the screen shows what this answers and computes none of it.
 *
 *   validate(body)                  → null | { field, error }   the shape of `{ adjustedCents, reductionPercent, ledger: { seance, arrival, end } }` (each optional; `null` clears)
 *   targetCents({ brutCents, adjustCents, reductionPercent })   the session's price: the typed price, else the gross less the reduction, else the gross
 *   absorbedCents({ ledgerTotalCents, othersCents })            the line's price when its bucket's total is frozen: what the other lines leave of it, or null when they exceed it
 */

const BUCKET_KEYS = ['seance', 'arrival', 'end'];
const isCents = (value) => Number.isInteger(value) && value >= 0 && value <= 100000000;

function validate(body) {
  if (body.adjustedCents !== undefined && body.adjustedCents !== null && !isCents(body.adjustedCents)) return { field: 'adjustedCents', error: 'Prix ajusté : montant en centimes, entier positif.' };
  if (body.ledger !== undefined && (body.ledger === null || typeof body.ledger !== 'object' || Array.isArray(body.ledger))) return { field: 'ledger', error: 'Montant ajusté invalide.' };
  for (const [key, value] of Object.entries(body.ledger || {})) {
    if (!BUCKET_KEYS.includes(key) || (value !== null && !isCents(value))) return { field: `ledger.${key}`, error: 'Montant ajusté : montant en centimes, entier positif.' };
  }
  const pct = body.reductionPercent;
  if (pct !== undefined && pct !== null && !(typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 100)) return { field: 'reductionPercent', error: 'Réduction : de 0 à 100 %.' };
  return null;
}

function targetCents({ brutCents, adjustCents = null, reductionPercent = null }) {
  if (Number.isInteger(adjustCents)) return adjustCents;
  const pct = Number(reductionPercent);
  if (Number.isFinite(pct) && pct > 0) return Math.round((brutCents * (100 - pct)) / 100);
  return brutCents;
}

const absorbedCents = ({ ledgerTotalCents, othersCents }) => (ledgerTotalCents - othersCents >= 0 ? ledgerTotalCents - othersCents : null);

module.exports = { validate, targetCents, absorbedCents };
