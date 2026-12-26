/**
 * The overflow lodging a guest may add to the stay from « Voyageurs » (specs/guest-app/guest-app-party-and-beds.md section D, rules 32-38): the facts the page is judged on and the
 * write — the main stay's added travellers and a linked reservation of the overflow lodging, in one transaction.
 *
 *   facts(reservationId, { overflowPropertyId, add?, persons? }) → null (no live reservation) or
 *     { free, maxGuests, split, overflow, main }
 *   book(reservationId, { overflowPropertyId, add, persons, label, paid?, acceptedTotalCents? }) → { status, body, addedCents, overflowCents, emit }
 *
 * `add` is `{ adults, teens, children, babies }` (what the guest adds), `persons` how many of the added guests sleep at the overflow lodging; they are taken adults first, then teens, then
 * children (`splitOf`), and the main lodging's supplement is judged for the rest only (`travellersOffer`, the fiche's own dry run). The overflow lodging's price is a dry run of the fiche's
 * CREATE path (`performCreate`): nights, mandatory options, tourist tax, and the stay's own bed linen option; whatever the create refuses (dates taken by a stay or an iCal block, capacity,
 * minimum nights, no price) makes it not free. Money: the card pays both parts; the linked stay is created with no acompte and its price recorded as paid.
 */
const { toCents } = require('../../../shared/money');
const travellers = require('./travellersOffer');

const database = () => require('../../../database');
const reservations = () => require('../models/reservationsModel');
const controller = () => require('../controllers/reservationsController');
const { storedStay, isComposed } = require('./stayOfferSupport');
const support = () => require('../controllers/reservationsSupport');
const recorder = () => require('./stayPaymentRecorder');

const ROLLBACK = Symbol('overflowRollback');
const GUESTS = Object.freeze(['adults', 'teens', 'children']);

const countOf = (value) => Math.max(0, Math.floor(Number(value || 0)));

/** Adults first, then teens, then children go to the overflow lodging; the rest (and every baby) stays on the main stay. */
function splitOf(add, persons) {
  let left = countOf(persons);
  const overflow = { adults: 0, teens: 0, children: 0 };
  const main = { babies: countOf(add && add.babies) };
  GUESTS.forEach((kind) => {
    const asked = countOf(add && add[kind]);
    overflow[kind] = Math.min(asked, left);
    left -= overflow[kind];
    main[kind] = asked - overflow[kind];
  });
  return { overflow, main, overflowCount: GUESTS.reduce((n, kind) => n + overflow[kind], 0), mainCount: GUESTS.reduce((n, kind) => n + main[kind], 0) + main.babies };
}

const bodyOf = (stay, overflowPropertyId, guests) => ({
  propertyId: Number(overflowPropertyId),
  clientId: stay.clientId,
  startDate: stay.startDate,
  endDate: stay.endDate,
  checkInTime: stay.checkInTime,
  checkOutTime: stay.checkOutTime,
  platform: 'direct',
  ...guests,
  babies: 0,
  singleBeds: 0,
  doubleBeds: 0,
  babyBeds: 0,
  depositDisabled: 1,
  touristTaxInComplement: false,
  // The stay's own bed linen option: the overflow lodging's bed plan can only be assigned with one (rule 13), and the create drops it where it is not offered.
  options: (stay.options || []).filter((o) => support().hasBedLinenOption([{ optionId: o.optionId }])).map((o) => ({ optionId: Number(o.optionId), quantity: Number(o.quantity || 1) })),
});

const nightsOf = (stay) => Math.round((Date.parse(stay.endDate) - Date.parse(stay.startDate)) / 86400000);

// What the overflow lodging's create would store: the figures and the lines naming them. `collectable`: all of it falls before the arrival, in the card payment.
function overflowQuoteOf(planned) {
  const { stay } = planned;
  const optionLines = (stay.options || []).filter((o) => toCents(o.totalPrice) > 0 && !o.offered).map((o) => ({ title: String(o.title || ''), cents: toCents(o.totalPrice) }));
  const optionsCents = optionLines.reduce((n, line) => n + line.cents, 0);
  const taxCents = toCents(stay.touristTaxTotal);
  const stayCents = toCents(stay.finalPrice) - optionsCents;
  const totalCents = toCents(stay.finalPrice) + taxCents;
  const nights = nightsOf(stay);
  return {
    stayCents, optionLines, taxCents, totalCents, nights, collectable: toCents(stay.complementAmount) === 0 && toCents(stay.depositAmount) + toCents(stay.balanceAmount) === totalCents,
    perNightCents: nights > 0 && stayCents % nights === 0 ? stayCents / nights : null,
  };
}

function planOverflow(stay, overflowPropertyId, guests) {
  const planned = controller().performCreate(bodyOf(stay, overflowPropertyId, guests), { dryRun: true });
  return planned.status === 200 && planned.stay ? { planned, quote: overflowQuoteOf(planned) } : null;
}

/** The overflow lodging's availability and, with `add` and `persons`, the combined facts of the addition (main supplement for the rest + the overflow lodging's price). */
function facts(reservationId, { overflowPropertyId, add = null, persons = 0 } = {}) {
  const stay = storedStay(reservationId);
  if (!stay || isComposed(stay) || !overflowPropertyId || Number(overflowPropertyId) === Number(stay.propertyId)) return null;
  const maxGuests = countOf((reservations().getPropertyCapacity(Number(overflowPropertyId)) || {}).maxGuests);
  const split = splitOf(add, persons);
  const asked = split.overflowCount > 0 ? split.overflow : { adults: 1, teens: 0, children: 0 };
  let plan = null;
  try {
    plan = planOverflow(stay, overflowPropertyId, asked);
  } catch (error) {
    console.error('[overflowOffer] preview failed', error);
  }
  const out = {
    free: Boolean(plan && plan.quote.collectable), maxGuests, split, overflow: null, main: null,
  };
  if (!out.free || split.overflowCount === 0) return out;
  if (split.overflowCount > maxGuests) return { ...out, free: false };
  out.overflow = plan.quote;
  if (split.mainCount > 0) out.main = travellers.facts(stay.id, split.main);
  return out;
}

/**
 * The addition written: the main stay's own travellers (when some remain) and the linked reservation, together or not at all.
 * `paid` (card): `{ amountCents, paidDate, ref }` — judged against both prices at write time. → `{ status, body, addedCents, overflowCents, overpaidCents, emit }`.
 */
function book(reservationId, {
  overflowPropertyId, add, persons, label = null, paid = null, acceptedTotalCents = null,
}) {
  const stay = storedStay(reservationId);
  const split = splitOf(add, persons);
  if (!stay || isComposed(stay) || split.overflowCount < 1) return { status: 400, body: { code: 'INVALID_COUNT' } };
  let result = null;
  let created = null;
  let mainCents = 0;
  let overflowCents = 0;
  const refuse = (status, body) => { result = { status, body }; throw ROLLBACK; };
  try {
    database().transaction(() => {
      if (split.mainCount > 0) {
        const mainPaid = paid ? { ...paid } : null;
        const main = travellers.add(stay.id, split.main, { label, paid: mainPaid && mainPaid.amountCents > 0 ? mainPaid : null });
        if (main.status !== 200) { result = main; throw ROLLBACK; }
        mainCents = main.addedCents;
      }
      created = controller().performCreate(bodyOf(stay, overflowPropertyId, split.overflow));
      if (created.status !== 200) refuse(409, { code: 'ANNEX_NOT_FREE', ...(created.body && created.body.error ? { message: created.body.error } : {}) });
      const quote = overflowQuoteOf(created);
      overflowCents = quote.totalCents;
      if (!quote.collectable) refuse(409, { code: 'ANNEX_NOT_FREE' });
      if (acceptedTotalCents != null && Number(acceptedTotalCents) !== mainCents + overflowCents) refuse(409, { code: 'PRICE_CHANGED', totalCents: mainCents + overflowCents });
      if (paid && mainCents + overflowCents > Number(paid.amountCents || 0)) refuse(409, { code: 'PRICE_ROSE', totalCents: mainCents + overflowCents });
      const linkedId = created.body.id;
      if (paid && overflowCents > 0) recorder().recordStayPayment(recorder().defaultDeps(), { reservationId: linkedId, bucket: 'full', paidDate: paid.paidDate, keepPaymentOnCaptureFailure: true });
      if (label) reservations().addHistoryEntry(linkedId, 'update', [{ field: 'source', label: 'Origine', from: null, to: `${label} (séjour n° ${stay.reservationNumber || stay.id})` }]);
    })();
  } catch (error) {
    if (error !== ROLLBACK) throw error;
    return result;
  }
  return {
    status: 200,
    body: { overflowReservationId: created.body.id, reservationNumber: created.body.reservationNumber },
    addedCents: mainCents,
    overflowCents,
    overpaidCents: paid ? Math.max(0, Number(paid.amountCents || 0) - mainCents - overflowCents) : 0,
    emit: created.emit,
  };
}

module.exports = { facts, book, splitOf };
