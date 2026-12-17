/**
 * Bank-transfer references (specs/payments/quote-full-or-installments.md §3.4, rules 14-15).
 *
 * A reference is `<number> <SUFFIX>`: the number is the devis number for a stay born from a devis (kept after the conversion — the guest already
 * has it), the reservation number otherwise. Suffixes: `INTEGRAL`, `ACOMPTE`, `ECH2` … `ECHn`, `SOLDE` (the last installment of a plan).
 *
 * The matcher reads a reference tolerantly: case and accents are ignored, a devis number may be split by any separators (never glued), and the reference may sit anywhere
 * in the counterparty, the label, the reference or the note of a bank credit. Pure: no DB, no clock.
 */

const KINDS = Object.freeze({ INTEGRAL: 'integral', ACOMPTE: 'acompte', SOLDE: 'solde', INSTALLMENT: 'installment' });

/** `ACOMPTE` for the first installment, `SOLDE` for the last one of the plan (`count`), `ECH<n>` between. */
function installmentSuffix(number, count) {
  const n = Number(number);
  if (n <= 1) return 'ACOMPTE';
  return n === Number(count) ? 'SOLDE' : `ECH${n}`;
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

const strip = (text) => String(text == null ? '' : text).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const SEP = '[\\s\\-./_]+';

function readSuffix(word, digits) {
  if (word === 'INTEGRAL') return { kind: KINDS.INTEGRAL, installment: null };
  if (word === 'ACOMPTE') return { kind: KINDS.ACOMPTE, installment: 1 };
  if (word === 'SOLDE') return { kind: KINDS.SOLDE, installment: null };
  if (digits) return { kind: KINDS.INSTALLMENT, installment: Number(digits) };
  return { kind: null, installment: null };
}

/**
 * A devis number `AAAA-MM-###` restarts every month, exactly like the compact reservation number `AAAAMM###`: written without separators the two collide.
 * So a devis number only matches when its three blocks are split by at least one separator (hyphen, space, dot, slash, underscore); its suffix then
 * is read from the same tokenised text, each block bounded, so neighbouring digits (« VIR 12 », « 450,00 », « 1500EUR ») never glue onto it.
 */
function parseDevisNumber(texts, [year, month, seq]) {
  const pattern = new RegExp(`(?<![0-9])${year}${SEP}${month}${SEP}${seq}(?![0-9])(?:[^A-Z0-9]*(?:(INTEGRAL|ACOMPTE|SOLDE)(?![A-Z0-9])|ECH[ \\-._]?([0-9]{1,2})(?![0-9])))?`);
  let found = null;
  for (const text of texts) {
    const match = pattern.exec(strip(text));
    if (!match) continue;
    const result = readSuffix(match[1], match[2]);
    if (!found || (found.kind === null && result.kind !== null)) found = result;
  }
  return found;
}

/**
 * What a bank text says about `number`: `null` when the number is not in it (a longer number that merely contains it does not count),
 * otherwise `{ kind, installment }` — `kind` one of `integral`, `acompte`, `installment` (`installment` = n ≥ 2), `solde`, or `null` when the
 * number stands without a suffix. A devis number needs its separators; any other number (a reservation number) is read compactly.
 */
function parseReference(texts, number) {
  const list = Array.isArray(texts) ? texts : [texts];
  const devis = /^\s*([0-9]{4})[^0-9]+([0-9]{2})[^0-9]+([0-9]+)\s*$/.exec(String(number == null ? '' : number));
  if (devis) return parseDevisNumber(list, devis.slice(1));
  const wanted = normalize(number);
  if (!wanted) return null;
  const haystack = list.map(normalize).filter(Boolean);
  const pattern = new RegExp(`(?<![0-9])${escapeRegExp(wanted)}(?![0-9])(INTEGRAL|ACOMPTE|SOLDE|ECH([0-9]{1,2}))?`);
  let found = null;
  for (const text of haystack) {
    const match = pattern.exec(text);
    if (!match) continue;
    const result = readSuffix(match[1], match[2]);
    // A suffix wins over a bare number found in another field.
    if (!found || (found.kind === null && result.kind !== null)) found = result;
  }
  return found;
}

/**
 * The devis numbers (`AAAA-MM-###`, separators of rule 15 required) a bank text names, in the canonical written form — whether or not such a devis exists.
 * `null`-safe, in order of appearance, each once.
 */
function devisNumbersIn(texts) {
  const list = Array.isArray(texts) ? texts : [texts];
  const found = [];
  for (const text of list) {
    const pattern = new RegExp(`(?<![0-9])(20[0-9]{2})${SEP}([0-9]{2})${SEP}([0-9]{3})(?![0-9])`, 'g');
    for (const match of strip(text).matchAll(pattern)) {
      const number = `${match[1]}-${match[2]}-${match[3]}`;
      if (!found.includes(number)) found.push(number);
    }
  }
  return found;
}

module.exports = { devisNumbersIn, KINDS, installmentSuffix, buildReference, referenceNumberOf, normalize, parseReference };
