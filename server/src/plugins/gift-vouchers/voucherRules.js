/**
 * What a voucher is, as pure rules (specs/gift-vouchers/gift-vouchers.md rules 5-11, 28, 31). No database, no clock: the caller
 * hands the dates in, a suite moves them.
 */

const { longDate } = require('./publicTextsEn');

const DEFAULT_MIN_CENTS = 2000;
const DEFAULT_MAX_CENTS = 200000;
const DEFAULT_VALIDITY_MONTHS = 18;
const MAX_VALIDITY_MONTHS = 120;
// Week-weekend-and-print spec rule 13 — the validity is picked from a short list, in a campaign, on « Nouveau bon » and for a hand-made voucher.
const VALIDITY_CHOICES = Object.freeze([3, 6, 12, 18, 24]);
const VALIDITY_REFUSAL = 'La validité doit être de 3, 6, 12, 18 ou 24 mois.';
// Rule 10 — a bath voucher is sold for the week or for the weekend of the outside grid.
const PERIODS = Object.freeze(['week', 'weekend']);
const PERIOD_LABELS = Object.freeze({ week: 'semaine', weekend: 'week-end' });

/** « · week-end » — the period a bath voucher was sold for (rule 12 of the week-weekend spec), nothing for a voucher sold before periods existed. */
const periodSuffix = (resource) => (resource && resource.period && PERIOD_LABELS[resource.period] ? ` · ${PERIOD_LABELS[resource.period]}` : '');
const FRONT_PRICE_POSITIONS = Object.freeze(['bottom-right', 'bottom-left', 'top-right', 'top-left', 'none']);
const DEFAULT_VAT_PERCENT = 10;

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

// Rule 41 — the `paymentMethod` of an order issued « Offert » (no sale, no VAT): never one of the tenders of the core.
const OFFERED_METHOD = 'offered';

const MONEY_KINDS = Object.freeze(['issue', 'hold', 'release', 'redeem', 'refund', 'adjust', 'cancel']);
const NOTE_KINDS = Object.freeze(['extend', 'reveal', 'mail']);
const KINDS = Object.freeze([...MONEY_KINDS, ...NOTE_KINDS]);

// Rule 31 — the direction each kind moves the balance: +1 adds, -1 takes, 0 either (adjust), null carries no money.
const SIGN = Object.freeze({
  issue: 1, release: 1, refund: 1, hold: -1, redeem: -1, cancel: -1, adjust: 0, extend: null, reveal: null, mail: null,
});

const STATES = Object.freeze(['pending', 'active', 'started', 'exhausted', 'expired', 'cancelled']);

/** The Paris calendar day of an instant: the shop's day, whatever the server's zone (rules 7, 25). */
const parisDate = (instant) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

/** `1 234,50 €` — plain spaces, so every embedded face draws it. */
function formatEuros(cents) {
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${cents < 0 ? '-' : ''}${whole},${String(abs % 100).padStart(2, '0')} €`;
}

const formatFrDate = (iso) => String(iso).split('-').reverse().join('/');
/** « 2027-02-15 » (or an ISO instant) → « 15 February 2027 »: the date of the English mail (the month table is `publicTextsEn`'s). */
const formatEnDate = (iso) => { const [year, month, day] = String(iso).slice(0, 10).split('-'); return longDate(day, month, year); };

const MONTHS_FR = Object.freeze(['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']);
/** `2028-05-27` → `27 mai 2028` (the first of the month is `1er`): the date as the back of a card writes it. */
const formatLongFrDate = (iso) => {
  const [year, month, day] = String(iso).split('-').map(Number);
  return `${day === 1 ? '1er' : day} ${MONTHS_FR[month - 1]} ${year}`;
};

const isIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** Rules 6, 24 — the amount, in whole cents between the bounds: `{ ok: true, cents }` or `{ ok: false, code }`. */
function checkAmountCents(value, { minAmountCents = DEFAULT_MIN_CENTS, maxAmountCents = DEFAULT_MAX_CENTS } = {}) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return { ok: false, code: 'AMOUNT_INVALID' };
  if (value < minAmountCents || value > maxAmountCents) return { ok: false, code: 'VOUCHER_AMOUNT_OUT_OF_BOUNDS' };
  return { ok: true, cents: value };
}

/**
 * Rule 43 — the VAT rate a text or a number states, in percent: from 0 to 100, at most two decimals, `,` or `.`.
 * → `{ ok: true, percent }` or `{ ok: false, message }` (the sentence the operator reads).
 */
function checkVatRate(value) {
  const raw = (typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '').trim().replace(/\s/g, '').replace(',', '.');
  if (raw === '') return { ok: false, message: 'Saisir un taux (0 si les bons ne portent pas de TVA).' };
  if (!/^\d+(\.\d+)?$/.test(raw)) return { ok: false, message: 'Saisir un nombre, par exemple 10 ou 5,5.' };
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return { ok: false, message: 'Deux décimales au plus.' };
  const percent = Number(raw);
  if (percent > 100) return { ok: false, message: 'Saisir un taux entre 0 et 100 %.' };
  return { ok: true, percent };
}

/** Rule 43 — a TTC amount cut into HT and VAT at `percent`, to the cent: HT = round(TTC / (1 + rate)), VAT = TTC − HT. */
function vatSplit(amountCents, percent) {
  const basisPoints = Math.round(Number(percent) * 100);
  const htCents = Math.round((amountCents * 10000) / (10000 + basisPoints));
  return { ratePercent: Number(percent), htCents, vatCents: amountCents - htCents };
}

/**
 * Rules 11, 43 — the VAT of a voucher as lines `[{ ratePercent, htCents, vatCents }]`: the frozen lines of a composed voucher (one per rate its contents carry),
 * else the single rate of an amount voucher cut from its TTC.
 */
function vatLinesOf(voucher) {
  const stored = parseJson(voucher.vatLines, null);
  const gross = Array.isArray(stored) && stored.length ? stored : [vatSplit(voucher.amountCents, voucher.vatRatePercent)];
  return netOfDiscount(gross, Number(voucher.discountCents) || 0);
}

/** What the buyer paid: the face value less the promo code's discount (specs/site/promo-codes.md rule 13); an order or a voucher with no code pays its face value. */
const paidCentsOf = (row) => Number(row.amountCents) - (Number(row.discountCents) || 0);

/** `total` cents shared over `weights` in proportion, the cents left going to the largest remainders (specs/pricing/pricing-components.md rule 40). */
function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0) || !(sum > 0)) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const shares = exact.map(Math.floor);
  let left = total - shares.reduce((a, b) => a + b, 0);
  exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index)
    .forEach(({ index }) => { if (left > 0) { shares[index] += 1; left -= 1; } });
  return shares;
}

/** Rule 13 of the promo codes — the promo code's discount shared over the VAT lines in proportion to what each holds, each line then cut again at its rate on what is left. */
function netOfDiscount(lines, discountCents) {
  if (!(discountCents > 0)) return lines;
  const gross = lines.map((line) => line.htCents + line.vatCents);
  const shares = allocate(Math.min(discountCents, gross.reduce((a, b) => a + b, 0)), gross);
  return lines.map((line, index) => vatSplit(gross[index] - shares[index], line.ratePercent));
}

/** Rule 11 — the frozen contents of a voucher or an order: `{ kind: 'lodging' }` or a composed resource; an unreadable value reads as the lodging kind it started as. */
function contentsOf(row) {
  const parsed = parseJson(row && row.contents, null);
  return parsed && typeof parsed === 'object' && (parsed.kind === 'lodging' || parsed.kind === 'resource') ? parsed : { kind: 'lodging' };
}

/** `10 %`, `5,5 %` — the rate as the French read it. */
const formatPercent = (percent) => `${String(Number(percent)).replace('.', ',')} %`;

/** Rule 7 — the issue date plus `months`, a 31st landing on the last day of a shorter month. */
function addMonths(isoDate, months) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Rule 7 — frozen on the voucher at issue: later changes of the setting never move it. */
const expiryFor = (issueDate, validityMonths = DEFAULT_VALIDITY_MONTHS) => addMonths(issueDate, validityMonths);

/** Rule 11 — the balance is the sum of the money movements, nothing else. */
const balanceOf = (movements) => movements.reduce((sum, m) => sum + (MONEY_KINDS.includes(m.kind) ? Number(m.amountCents) : 0), 0);

/**
 * Rule 10 — the six states. Only `cancelled` and an order with no voucher yet (`pending`) are stored; `started`
 * (usable, balance below the issued amount), `exhausted` and `expired` are read from the ledger and the date.
 * An exhausted voucher is never reported expired.
 */
function stateOf({ voucher, balanceCents, today }) {
  if (!voucher) return 'pending';
  if (voucher.cancelledAt) return 'cancelled';
  if (balanceCents <= 0) return 'exhausted';
  if (today > voucher.expiresOn) return 'expired';
  return balanceCents < voucher.amountCents ? 'started' : 'active';
}

/** Delete-and-hide-finished spec rule 9 — a voucher that can no longer be used: the list hides these unless asked. */
const FINISHED_STATES = Object.freeze(['exhausted', 'expired', 'cancelled']);
const isFinished = (state) => FINISHED_STATES.includes(state);

/** Rules 1-2 — whether a voucher can be deleted: only a cancelled one, and not while a refund line is still owed. → null, or the refusal code. */
function deleteRefusal({ state, refunds }) {
  if (state !== 'cancelled') return 'VOUCHER_NOT_CANCELLED';
  return refunds.some((r) => !r.settledAt) ? 'REFUND_STILL_OWED' : null;
}

/** Whether a voucher in `state` can still pay for something now (rule 8). */
const isUsable = (state) => state === 'active' || state === 'started';

/**
 * Rules 28, 31 — whether a movement keeps the ledger sound: the right sign for its kind, and a balance that stays in
 * `[0, issued amount]`. → null when it does, else the refusal code.
 */
function movementRefusal({ kind, amountCents, balanceCents, issuedCents }) {
  if (!KINDS.includes(kind)) return 'MOVEMENT_KIND_INVALID';
  const sign = SIGN[kind];
  if (sign === null) return amountCents === 0 ? null : 'MOVEMENT_AMOUNT_INVALID';
  if (!Number.isSafeInteger(amountCents) || (amountCents === 0 && kind !== 'cancel')) return 'MOVEMENT_AMOUNT_INVALID';
  if (sign !== 0 && amountCents !== 0 && Math.sign(amountCents) !== sign) return 'MOVEMENT_AMOUNT_INVALID';
  const after = balanceCents + amountCents;
  if (after < 0) return 'BALANCE_BELOW_ZERO';
  if (after > issuedCents) return 'BALANCE_ABOVE_ISSUED';
  return null;
}

const WITHDRAWAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Rule 39 — a voucher bought online with no date can be withdrawn for 14 days (art. L221-18): the day of the payment and the 14 days after it. → `{ open, endsOn }`,
 * the days counted on the shop's Paris calendar (`paidOn`, `today`: `YYYY-MM-DD`).
 */
function withdrawalOf({ paidOn, today }) {
  const endsOn = new Date(Date.parse(`${paidOn}T00:00:00Z`) + WITHDRAWAL_DAYS * DAY_MS).toISOString().slice(0, 10);
  return { open: today <= endsOn, endsOn };
}

/** Rule 25 — a new expiry date: a real date, in the future. */
function extensionRefusal({ expiresOn, today }) {
  if (!isIsoDate(expiresOn)) return 'DATE_INVALID';
  return expiresOn > today ? null : 'DATE_NOT_IN_FUTURE';
}

/** Rules 27, 32 of specs/resources/per-person-equipment.md — the one name of the equipment an outside customer pays, on every view and document of a voucher (the article's own name stays the hosted guests'). */
const EXTRA_PERSON_LABEL = 'Personne supplémentaire';

module.exports = {
  EXTRA_PERSON_LABEL,
  DEFAULT_MIN_CENTS,
  DEFAULT_MAX_CENTS,
  DEFAULT_VALIDITY_MONTHS,
  MAX_VALIDITY_MONTHS,
  VALIDITY_CHOICES,
  VALIDITY_REFUSAL,
  PERIODS,
  PERIOD_LABELS,
  periodSuffix,
  FRONT_PRICE_POSITIONS,
  DEFAULT_VAT_PERCENT,
  MONEY_KINDS,
  KINDS,
  STATES,
  SIGN,
  isIsoDate,
  parisDate,
  formatEuros,
  formatFrDate,
  formatEnDate,
  formatLongFrDate,
  checkAmountCents,
  checkVatRate,
  vatSplit,
  formatPercent,
  OFFERED_METHOD,
  vatLinesOf,
  paidCentsOf,
  allocate,
  contentsOf,
  parseJson,
  addMonths,
  expiryFor,
  balanceOf,
  stateOf,
  isUsable,
  FINISHED_STATES,
  isFinished,
  deleteRefusal,
  movementRefusal,
  extensionRefusal,
  withdrawalOf,
  WITHDRAWAL_DAYS,
};
