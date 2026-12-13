/**
 * Bank-transfer references (specs/payments/quote-full-or-installments.md §3.4, rules 14-15).
 *
 * A reference is `<number> <SUFFIX>`: the number is the devis number for a stay born from a devis (kept after the conversion — the guest already
 * has it), the reservation number otherwise. Suffixes: `INTEGRAL`, `ACOMPTE`, `ECH2` … `ECHn`, `SOLDE`.
 *
 * The matcher reads a reference tolerantly: case, spaces, hyphens, accents and any punctuation are ignored, and the reference may sit anywhere
 * in the counterparty, the label, the reference or the note of a bank credit. Pure: no DB, no clock.
 */

const KINDS = Object.freeze({ INTEGRAL: 'integral', ACOMPTE: 'acompte', SOLDE: 'solde', INSTALLMENT: 'installment' });

/** `ACOMPTE` for the first installment, `ECH<n>` for the others. */
function installmentSuffix(number) {
  const n = Number(number);
  return n <= 1 ? 'ACOMPTE' : `ECH${n}`;
}

/** The text the guest writes on the transfer: « 2026-12-004 ECH2 ». */
function buildReference(number, suffix) {
  const base = String(number == null ? '' : number).trim();
  const tail = String(suffix || '').trim().toUpperCase();
  return base && tail ? `${base} ${tail}` : '';
}

/** The number of the stay a reference carries: the devis number it was born from, the reservation number otherwise. */
function referenceNumberOf({ devisNumber, reservationNumber } = {}) {
  const devis = String(devisNumber || '').trim();
  return devis || String(reservationNumber || '').trim();
}

// Case, accents, spaces, hyphens and punctuation out: « 2026 12 004 ech 2 » reads « 202612004ECH2 ».
function normalize(text) {
  return String(text == null ? '' : text).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What a bank text says about `number`: `null` when the number is not in it (a longer number that merely contains it does not count),
 * otherwise `{ kind, installment }` — `kind` one of `integral`, `acompte`, `installment` (`installment` = n ≥ 2), `solde`, or `null` when the
 * number stands without a suffix.
 */
function parseReference(texts, number) {
  const wanted = normalize(number);
  if (!wanted) return null;
  const haystack = (Array.isArray(texts) ? texts : [texts]).map(normalize).filter(Boolean);
  const pattern = new RegExp(`(?<![0-9])${escapeRegExp(wanted)}(?![0-9])(INTEGRAL|ACOMPTE|SOLDE|ECH([0-9]{1,2}))?`);
  let found = null;
  for (const text of haystack) {
    const match = pattern.exec(text);
    if (!match) continue;
    let result = { kind: null, installment: null };
    if (match[1] === 'INTEGRAL') result = { kind: KINDS.INTEGRAL, installment: null };
    else if (match[1] === 'ACOMPTE') result = { kind: KINDS.ACOMPTE, installment: 1 };
    else if (match[1] === 'SOLDE') result = { kind: KINDS.SOLDE, installment: null };
    else if (match[2]) result = { kind: KINDS.INSTALLMENT, installment: Number(match[2]) };
    // A suffix wins over a bare number found in another field.
    if (!found || (found.kind === null && result.kind !== null)) found = result;
  }
  return found;
}

module.exports = { KINDS, installmentSuffix, buildReference, referenceNumberOf, normalize, parseReference };
