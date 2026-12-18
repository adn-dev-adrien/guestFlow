/**
 * The rules of a promo code (specs/site/promo-codes.md rules 1-4, 7-8). Pure: no database, no clock of its own (`clock` is `localNow()`'s `{ today, nowTime }`),
 * so a code is judged the same way for the quote the visitor reads and for the order it creates.
 */

const { randomInt } = require('node:crypto');

const CODE_PATTERN = /^[A-Z0-9-]{3,20}$/;
const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
const MODES = ['percent', 'amount'];
const MAX_PERCENT = 90;
const MAX_AMOUNT_CENTS = 1000000;
const NOTE_MAX = 200;
// 8 random characters without look-alikes (no 0/O, no 1/I).
const GENERATED_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GENERATED_LENGTH = 8;

const NBSP = ' ';
const frenchEuros = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')}${NBSP}€`;
const rateText = (value, lang) => String(Number(value)).replace('.', lang === 'en' ? '.' : ',');

/** Rule 1 — `' noel25 '` → `NOEL25`; anything that is not text reads as empty. */
const normaliseCode = (typed) => (typeof typed === 'string' ? typed.trim().toUpperCase() : '');

/** Rule 1 — « Générer »: `GENERATED_LENGTH` characters drawn by `pick(n)` (an integer in [0, n), a CSPRNG by default: a code is a secret). */
function generateCode(pick = randomInt) {
  let out = '';
  for (let i = 0; i < GENERATED_LENGTH; i += 1) out += GENERATED_ALPHABET[pick(GENERATED_ALPHABET.length)];
  return out;
}

const clockText = (clock) => `${clock.today} ${clock.nowTime}`;

/** Rule 1 — a `YYYY-MM-DD HH:MM` that is a real date and time. */
function validWallClock(text) {
  const parts = WALL_CLOCK.exec(String(text || ''));
  if (!parts) return false;
  const [, y, mo, d, h, mi] = parts.map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && h < 24 && mi < 60;
}

const hasAtMostTwoDecimals = (number) => Math.abs(number * 100 - Math.round(number * 100)) < 1e-6;

/** Rule 2 — `[{ kind, items: 'all' | [id, …] }]`, at least one kind, each kind once, a selection never empty. */
function targetsOf(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'Choisir au moins un produit : séjours, bons cadeaux ou séances.' };
  const value = [];
  for (const entry of raw) {
    const kind = entry && typeof entry.kind === 'string' ? entry.kind : '';
    if (!kind || value.some((t) => t.kind === kind)) return { error: 'Chaque produit n’est indiqué qu’une fois.' };
    if (entry.items === 'all' || entry.items === undefined || entry.items === null) value.push({ kind, items: 'all' });
    else if (Array.isArray(entry.items) && entry.items.length && entry.items.every((id) => Number.isInteger(Number(id)) && Number(id) > 0)) {
      value.push({ kind, items: [...new Set(entry.items.map(Number))].sort((a, b) => a - b) });
    } else return { error: 'Une sélection ne peut pas être vide : choisir des éléments, ou tous.' };
  }
  return { value };
}

const canonicalTargets = (targets) => (targets || []).map((t) => ({ kind: t.kind, items: t.items === 'all' ? 'all' : [...t.items].map(Number).sort((a, b) => a - b) }))
  .sort((a, b) => a.kind.localeCompare(b.kind));

/**
 * Rules 1, 4 — the typed code, checked. `existing` is the stored code being edited (null on a creation), `uses` the count of its uses held or confirmed, `everUsed`
 * whether it ever took one (released included): a code that sold stays frozen even once every use was given back, so a late payment still finds it by its code.
 * → `{ ok: true, value }` | `{ ok: false, errors: [{ field, message }] }`; a frozen field of a used code is refused with a message naming it.
 */
function validateCode(body, {
  clock, existing = null, uses = 0, everUsed = uses > 0,
} = {}) {
  const errors = [];
  const source = body && typeof body === 'object' ? body : {};
  const value = {};
  const refuse = (field, message) => errors.push({ field, message });

  value.code = normaliseCode(source.code);
  if (!CODE_PATTERN.test(value.code)) refuse('code', 'Le code : de 3 à 20 caractères, lettres, chiffres et tirets.');

  value.mode = source.mode;
  if (!MODES.includes(source.mode)) refuse('mode', 'Choisir un pourcentage ou un montant.');

  const number = typeof source.value === 'string' ? Number(source.value.trim().replace(',', '.')) : source.value;
  if (typeof number !== 'number' || !Number.isFinite(number) || !(number > 0) || !hasAtMostTwoDecimals(number)) {
    refuse('value', 'Saisir un nombre positif, deux décimales au plus.');
  } else if (source.mode === 'percent' && number > MAX_PERCENT) {
    refuse('value', `Au plus ${MAX_PERCENT}${NBSP}%.`);
  } else if (source.mode === 'amount' && Math.round(number * 100) > MAX_AMOUNT_CENTS) {
    refuse('value', `Au plus ${frenchEuros(MAX_AMOUNT_CENTS)}.`);
  }
  // Kept as typed: a value with more than two decimals is refused above, never rounded.
  value.value = number;

  value.startsAt = source.startsAt;
  value.endsAt = source.endsAt;
  if (!validWallClock(source.startsAt)) refuse('startsAt', 'Date et heure de début : AAAA-MM-JJ HH:MM.');
  if (!validWallClock(source.endsAt)) refuse('endsAt', 'Date et heure de fin : AAAA-MM-JJ HH:MM.');
  if (validWallClock(source.startsAt) && validWallClock(source.endsAt)) {
    if (!(source.startsAt < source.endsAt)) refuse('endsAt', 'La fin doit suivre le début.');
    else if (clock && source.endsAt <= clockText(clock) && !(existing && existing.endsAt === source.endsAt)) refuse('endsAt', 'La fin ne peut pas être dans le passé.');
  }

  if (source.maxUses === undefined || source.maxUses === null || source.maxUses === '') value.maxUses = null;
  else {
    const max = typeof source.maxUses === 'string' && /^\d+$/.test(source.maxUses.trim()) ? Number(source.maxUses) : source.maxUses;
    if (!Number.isInteger(max) || max < 1) refuse('maxUses', 'Un nombre entier d’utilisations, 1 au moins, ou vide pour illimité.');
    else if (max < uses) refuse('maxUses', `Déjà ${uses} utilisation${uses > 1 ? 's' : ''} : ${uses} au moins.`);
    value.maxUses = max;
  }

  if (source.note !== undefined && source.note !== null && typeof source.note !== 'string') refuse('note', 'La note est un texte.');
  value.note = typeof source.note === 'string' ? source.note.trim().slice(0, NOTE_MAX) : '';

  const targets = targetsOf(source.targets);
  if (targets.error) refuse('targets', targets.error);
  value.targets = targets.value;

  if (existing && everUsed) {
    if (existing.code !== value.code) refuse('code', 'Le code ne change plus : il a déjà servi.');
    if (existing.mode !== value.mode) refuse('mode', 'Le type de remise ne change plus : le code a déjà servi.');
    if (Number(existing.value) !== Number(value.value)) refuse('value', 'La valeur ne change plus : le code a déjà servi.');
    if (existing.startsAt !== value.startsAt) refuse('startsAt', 'Le début ne change plus : le code a déjà servi.');
    if (targets.value && JSON.stringify(canonicalTargets(existing.targets)) !== JSON.stringify(canonicalTargets(targets.value))) {
      refuse('targets', 'Les produits concernés ne changent plus : le code a déjà servi.');
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

/**
 * Rule 3 — `disabled` by the operator's switch, `ended` after `endsAt`, `exhausted` once `maxUses` is reached (held + confirmed uses, decision A2),
 * `upcoming` before `startsAt`, else `active`.
 */
function stateOf(code, clock, used = 0) {
  if (Number(code.disabled) === 1) return 'disabled';
  const now = clockText(clock);
  if (now >= code.endsAt) return 'ended';
  if (code.maxUses != null && used >= Number(code.maxUses)) return 'exhausted';
  if (now < code.startsAt) return 'upcoming';
  return 'active';
}

/**
 * Rule 8 — what a code takes off `baseCents`: a percentage rounded half up to the cent, or the amount capped at the base (never above it: the purchase is then free).
 */
function discountOf({ mode, value }, baseCents) {
  const base = Math.max(0, Math.round(Number(baseCents) || 0));
  if (mode === 'percent') return Math.min(base, Math.floor((base * Math.round(Number(value) * 100) + 5000) / 10000));
  return Math.min(base, Math.round(Number(value) * 100));
}

/** Rule 8 — the line a visitor reads, « Code NOEL25 »; a percentage adds its rate, « Code NOEL25 (−15 %) » (English: « (−15%) »). */
const labelOf = (code) => `Code ${code.code}`;

function displayLabelOf(code, lang = 'fr') {
  if (code.mode !== 'percent') return labelOf(code);
  return lang === 'en' ? `Code ${code.code} (−${rateText(code.value, lang)}%)` : `Code ${code.code} (−${rateText(code.value, lang)}${NBSP}%)`;
}

const FR_PRODUCT = { lodging: 'à ce logement', voucher: 'à ce bon', session: 'à cette séance' };
const EN_PRODUCT = { lodging: 'to this property', voucher: 'to this voucher', session: 'to this session' };

/** `20/12 à 9 h` for `2026-12-20 09:00`; `20/12 at 9:00` in English. */
function startText(startsAt, lang = 'fr') {
  const [date, time] = startsAt.split(' ');
  const [, month, day] = date.split('-');
  const [hours, minutes] = time.split(':');
  if (lang === 'en') return `${day}/${month} at ${Number(hours)}:${minutes}`;
  return `${day}/${month} à ${Number(hours)} h${minutes === '00' ? '' : ` ${minutes}`}`;
}

/** Rule 7 — the refusal a visitor reads, in the language of the page. → `{ status, code, message }`. */
function refusalOf(reason, { lang = 'fr', kind = null, startsAt = null } = {}) {
  const en = lang === 'en';
  switch (reason) {
    case 'upcoming':
      return { status: 422, code: 'PROMO_NOT_YET', message: en ? `This code will be valid from ${startText(startsAt, 'en')}.` : `Ce code sera valable à partir du ${startText(startsAt, 'fr')}.` };
    case 'ended':
      return { status: 422, code: 'PROMO_ENDED', message: en ? 'This code has ended.' : 'Ce code est terminé.' };
    case 'unavailable':
      return { status: 422, code: 'PROMO_UNAVAILABLE', message: en ? 'This code is no longer available.' : 'Ce code n’est plus disponible.' };
    case 'product':
      return { status: 422, code: 'PROMO_NOT_FOR_PRODUCT', message: en ? `This code does not apply ${EN_PRODUCT[kind] || 'to this purchase'}.` : `Ce code ne s’applique pas ${FR_PRODUCT[kind] || 'à cet achat'}.` };
    case 'tries':
      return { status: 429, code: 'PROMO_TOO_MANY_TRIES', message: en ? 'Too many attempts, try again in a few minutes.' : 'Trop d’essais, réessayez dans quelques minutes.' };
    default:
      return { status: 422, code: 'PROMO_UNKNOWN', message: en ? 'This code is not valid.' : 'Ce code n’est pas valide.' };
  }
}

module.exports = {
  CODE_PATTERN, MODES, MAX_PERCENT, MAX_AMOUNT_CENTS, normaliseCode, generateCode, validateCode, targetsOf, canonicalTargets, stateOf, discountOf, labelOf, displayLabelOf, refusalOf, validWallClock, startText, frenchEuros,
};
