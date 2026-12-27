/**
 * Offering the stored lines of the end-of-stay complement from the fiche (specs/sas/offer-whole-complement.md rule 13). Pure.
 * The lines are the ones the departure SAS writes (ménage, serviettes manquantes, extincteur, carried lines), stored the way it stores them
 * (`offered: 1`, `amount: 0`, `originalAmount` = the real total) and addressed by the key its recap issues (`storedLineKey`). The mid-stay
 * lines are the engine's: they are rebuilt at every save and carry no offer.
 *
 *   keyedEndOfStayLines(detail)       → the offerable stored lines with their key
 *   sanitiseEndOfStayKeys(value)      → the keys of a request, or undefined when it names none (`undefined` = leave as is)
 *   withEndOfStayOffers(detail, keys) → the detail with the named lines offered and every other offerable line billed (a key that matches no line is ignored)
 *   endOfStayCollected(row)           → whether the complement is collected (books or caisse interne): closed to every offer (rule 4)
 */
const { storedLineKey, realOfStoredLine } = require('./departureSasPlan');
const { isAdjustmentLine } = require('./endOfStayAdjustment');

const KEY = /^stored:\d+:[0-9a-f]{8}$/;
const offerable = (line) => Boolean(line) && !isAdjustmentLine(line) && line.source !== 'midStayExtra';

const endOfStayCollected = (row) => Number((row || {}).endOfStayComplementPaid || 0) === 1 || Number((row || {}).endOfStayComplementPaidCash || 0) === 1;

function keyedEndOfStayLines(detail) {
  return (Array.isArray(detail) ? detail : []).map((line, index) => (offerable(line) ? { line, index, key: storedLineKey(line, index) } : null)).filter(Boolean);
}

function sanitiseEndOfStayKeys(value) {
  return Array.isArray(value) ? [...new Set(value.map(String).filter((key) => KEY.test(key)))] : undefined;
}

function withEndOfStayOffers(detail, keys) {
  const wanted = new Set(keys);
  return (Array.isArray(detail) ? detail : []).map((line, index) => {
    if (!offerable(line)) return line;
    const offered = wanted.has(storedLineKey(line, index));
    if (offered === (Number(line.offered || 0) === 1)) return line;
    const real = realOfStoredLine(line);
    if (offered) return { ...line, offered: 1, amount: 0, originalAmount: real };
    const { offered: _offered, originalAmount: _original, ...billed } = line;
    return { ...billed, amount: real };
  });
}

module.exports = { keyedEndOfStayLines, sanitiseEndOfStayKeys, withEndOfStayOffers, endOfStayCollected };
