/**
 * The travellers a guest adds from « Voyageurs » (specs/guest-app/guest-app-party-and-beds.md rules 1-8): the facts the page is judged on, and the write.
 *
 *   facts(reservationId, add?)         → null (no live reservation) or { counts, capacity, quote }
 *   add(reservationId, add, { label, paid }) → { status, body, addedCents } — the travellers written through the fiche's own save, in one transaction, with a history entry
 *
 * `add` is `{ adults, teens, children, babies }` (counts to ADD, whole stay). `quote` is the difference of a dry run of the fiche's save path with the new counts (the cot offer's
 * method, `babyBedOffer.js`): the stored night prices and the frozen tourist tax inputs apply, the stay is never repriced at today's tariff. Capacity is the fiche's own rule
 * (`capacity.js`), judged here at quote and at write time. Nothing is written when anything refuses.
 */
const { toCents } = require('../../../shared/money');
const { checkGuestCapacity } = require('./capacity');

const database = () => require('../../../database');
const reservations = () => require('../models/reservationsModel');
const controller = () => require('../controllers/reservationsController');
const extraSale = () => require('./extraSale');
const { storedBody } = require('./stayOrderLines');
const { storedStay, isComposed, saleOptions } = require('./stayOfferSupport');

const KINDS = Object.freeze(['adults', 'teens', 'children', 'babies']);
const ROLLBACK = Symbol('travellersRollback');

const countOf = (value) => Math.max(0, Math.floor(Number(value || 0)));
const countsOf = (source) => Object.fromEntries(KINDS.map((kind) => [kind, countOf(source && source[kind])]));
const guestsOf = (counts) => counts.adults + counts.teens + counts.children;
const sumOf = (counts) => KINDS.reduce((n, kind) => n + counts[kind], 0);

function capacityOf(stay, counts) {
  const property = reservations().getPropertyCapacity(stay.propertyId) || {};
  const maxGuests = countOf(property.maxGuests);
  const maxBabies = countOf(property.maxBabies);
  const guests = guestsOf(counts);
  return {
    maxGuests,
    maxBabies,
    guests,
    babies: counts.babies,
    // `null`: capacity not configured (maxGuests = 0), no ceiling.
    guestsLeft: maxGuests > 0 ? Math.max(0, maxGuests - guests) : null,
    babiesLeft: Math.max(0, maxBabies - counts.babies),
    property,
  };
}

const bodyWith = (stay, counts) => ({ ...storedBody(stay.id), ...counts });

// How many guests the stay's price already includes, as its own stored record says (what the engine billed it on).
const includedGuestsOf = (stay) => {
  try {
    const record = typeof stay.storedExtraGuests === 'string' ? JSON.parse(stay.storedExtraGuests) : stay.storedExtraGuests;
    const figures = (record && record.figures) || {};
    const paid = figures.resolvedPlatformPaidGuests;
    return Math.max(countOf(figures.includedGuests), paid == null ? 0 : countOf(paid));
  } catch {
    return 0;
  }
};

// A card payment is booked as the arrival complement paid: possible only when the addition is the whole of an otherwise empty, open arrival complement
// (the acompte and the solde already paid, nothing else owed there). Otherwise the money would have no bucket to land in and « À l'arrivée » is the only way.
const complementOpenEmpty = (stay) => toCents(stay.complementAmount) === 0 && Number(stay.complementPaid || 0) !== 1 && Number(stay.complementPaidCash || 0) !== 1;
const cardRoute = (stay, totalCents, complementCents) => ({ cardPayable: totalCents > 0 && complementOpenEmpty(stay) && complementCents === totalCents });

// The difference of the stay's two restatements by the same engine: what the added travellers bill (supplement, tourist tax) and how many of them the price already includes.
function quoteOf(stay, add, now) {
  const base = extraSale().__sale.restatedBase(stay.id, 'fiche');
  if (base.refused) return null;
  const next = countsOf(stay);
  KINDS.forEach((kind) => { next[kind] += add[kind]; });
  const preview = controller().performUpdate(stay.id, bodyWith(stay, next), { dryRun: true, ...saleOptions(base, now) });
  if (!preview || preview.status !== 200) return null;
  const supplementCents = Math.max(0, toCents(preview.row.finalPrice) - toCents(stay.finalPrice));
  const taxCents = Math.max(0, toCents(preview.row.touristTaxTotal) - toCents(stay.touristTaxTotal));
  const before = guestsOf(countsOf(stay));
  const added = guestsOf(add);
  const extraAdded = Math.min(added, Math.max(0, before + added - Math.max(includedGuestsOf(base.row), before)));
  const totalCents = supplementCents + taxCents;
  const complementCents = toCents(preview.row.complementAmount) - toCents(stay.complementAmount);
  return {
    supplementCents, taxCents, totalCents, includedCount: added - extraAdded, extraCount: extraAdded, ...cardRoute(stay, totalCents, complementCents),
  };
}

/** The counts of the stay, what the lodging still takes, and — when `add` carries travellers — the server's quote or the capacity refusal. */
function facts(reservationId, add = null) {
  const stay = storedStay(reservationId);
  if (!stay) return null;
  const counts = countsOf(stay);
  const capacity = capacityOf(stay, counts);
  const { property, ...shown } = capacity;
  const out = { counts, capacity: shown, composed: isComposed(stay), quote: null, refusal: null };
  const asked = countsOf(add);
  if (!add || !sumOf(asked) || out.composed) return out;
  const breach = checkGuestCapacity(property, Object.fromEntries(KINDS.map((kind) => [kind, counts[kind] + asked[kind]])));
  if (breach) return { ...out, refusal: { code: 'PARTY_OVER_CAPACITY', message: breach.message } };
  try {
    return { ...out, quote: quoteOf(stay, asked, new Date()) };
  } catch (error) {
    console.error('[travellersOffer] preview failed', error);
    return out;
  }
}

const CLOSED = Object.freeze({ status: 409, body: { code: 'OFFER_CLOSED' } });

// `paid` (card): { amountCents, paidDate } — the money received, judged against the price at write time (a price that rose is not honoured) and booked as the arrival complement paid.
// → { status, body, addedCents }.
function add(reservationId, addition, { label = null, paid = null, acceptedTotalCents = null } = {}) {
  const stay = storedStay(reservationId);
  const asked = countsOf(addition);
  if (!stay || !sumOf(asked)) return { status: 400, body: { code: 'INVALID_COUNT' } };
  if (isComposed(stay)) return CLOSED;
  const counts = countsOf(stay);
  const breach = checkGuestCapacity(capacityOf(stay, counts).property, Object.fromEntries(KINDS.map((kind) => [kind, counts[kind] + asked[kind]])));
  if (breach) return { status: 409, body: { code: 'PARTY_OVER_CAPACITY', message: breach.message } };
  let result = null;
  try {
    database().transaction(() => {
      const base = extraSale().__sale.restatedBase(stay.id, 'fiche');
      if (base.refused) { result = base.refused; throw ROLLBACK; }
      const next = { ...counts };
      KINDS.forEach((kind) => { next[kind] += asked[kind]; });
      result = controller().performUpdate(stay.id, bodyWith(stay, next), saleOptions(base, new Date()));
      if (result.status !== 200) throw ROLLBACK;
      const stored = reservations().getByIdWithDetails(stay.id);
      if (KINDS.some((kind) => countOf(stored[kind]) !== next[kind])) { result = CLOSED; throw ROLLBACK; }
      const total = toCents(stored.finalPrice) - toCents(stay.finalPrice) + toCents(stored.touristTaxTotal) - toCents(stay.touristTaxTotal);
      if (paid && !cardRoute(stay, total, toCents(stored.complementAmount) - toCents(stay.complementAmount)).cardPayable) { result = { status: 409, body: { code: 'NOT_COLLECTABLE' } }; throw ROLLBACK; }
      if (acceptedTotalCents != null && Number(acceptedTotalCents) !== total) { result = { status: 409, body: { code: 'PRICE_CHANGED', totalCents: total } }; throw ROLLBACK; }
      if (paid && total > Number(paid.amountCents || 0)) { result = { status: 409, body: { code: 'PRICE_ROSE', totalCents: total } }; throw ROLLBACK; }
      if (paid) reservations().settleArrivalComplement(stay.id, { mode: 'card', date: paid.paidDate });
    })();
  } catch (error) {
    if (error !== ROLLBACK) throw error;
    return result;
  }
  const stored = reservations().getByIdWithDetails(stay.id);
  const addedCents = toCents(stored.finalPrice) - toCents(stay.finalPrice) + toCents(stored.touristTaxTotal) - toCents(stay.touristTaxTotal);
  if (label) reservations().addHistoryEntry(stay.id, 'update', [{ field: 'source', label: 'Origine', from: null, to: String(label) }]);
  return { ...result, addedCents };
}

module.exports = { facts, add, KINDS };
