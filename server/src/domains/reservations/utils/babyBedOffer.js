/**
 * The cot a guest books from « Mon séjour » (specs/guest-app/guest-app-baby-bed-offer.md rules 2, 4, 5): the facts the offer is judged on, and the write.
 *
 *   facts(reservationId)                    → null (no live reservation) or { babies, babyBeds, started, cotsFree, sellsCots, unitCents }
 *   add(reservationId, count, { label })    → { status, body } — `count` more cots through the fiche's own save (reprice, held stock, supplement line, history)
 *
 * `unitCents` is what the fiche bills ONE more cot for the stay (a dry run of the sale path, the stored prices kept, so a price override, the Booking exemption and a grandfathered
 * stay answer as the fiche does). `add` judges the stock at write time and writes nothing when it refuses.
 */
const { toCents } = require('../../../shared/money');
const { findBabyBedOption } = require('../../catalogue/utils/babyBedSupplement');
const { getApplicableOptions } = require('../ports/catalogueProvider');

const database = () => require('../../../database');
const reservations = () => require('../models/reservationsModel');
const controller = () => require('../controllers/reservationsController');
const stayClock = () => require('../models/stayClockModel');
const extraSale = () => require('./extraSale');
const staySeams = () => require('./staySeams');
const { storedBody } = require('./stayOrderLines');

function storedStay(reservationId) {
  const stay = reservations().getByIdWithDetails(Number(reservationId));
  return stay && stay.kind === 'reservation' ? stay : null;
}

// A composed stay draws on the stock of several properties and its save re-derives its cots from the composition lines (domain-privatization rules 30, 71): no offer there.
const isComposed = (stay) => Boolean(staySeams().stockPropertyIdsOf({ id: stay.id }));

// The cots still free for the nights, the ones the stay already holds counted as taken: what it may add.
const cotsFreeOf = (stay) => (isComposed(stay) ? 0 : reservations().getBabyBedAvailability(stay.propertyId, stay.startDate, stay.endDate, null));

// Only the cot line moves: the stay is re-stated at today's engine, the cot added on top, and the write carries the difference onto the stored figures (extraSale rule 30,
// reservation-save-keeps-pricing rule 3) — never a reprice of the whole stay at today's tariff.
const saleOptions = (base, now) => ({ sale: 'fiche', saleBase: base.row, now, keepAutoTypes: ['baby_bed'] });

const bodyWith = (stay, babyBeds) => ({ ...storedBody(stay.id), babyBeds });

// Rule 6bis — the cots the guest books are collected at arrival, as « Ajouter au complément » routes a line the stay did not hold: the cot line joins the
// complement. A stay already holding cots keeps its line where it sits (the grown line follows its stored routing, arrivalTimeChange rule 14).
function complementBody(stay, babyBeds) {
  const body = bodyWith(stay, babyBeds);
  if (Number(stay.babyBeds || 0) > 0) return body;
  const option = findBabyBedOption(getApplicableOptions(database(), stay.propertyId));
  if (!option) return body;
  return { ...body, autoOptionsInComplement: [...new Set([...(body.autoOptionsInComplement || []), Number(option.id)])] };
}

function facts(reservationId) {
  const stay = storedStay(reservationId);
  if (!stay) return null;
  const phase = stayClock().create(database()).phaseForReservation(stay.id, new Date());
  const sellsCots = Boolean(findBabyBedOption(getApplicableOptions(database(), stay.propertyId)));
  const cotsFree = cotsFreeOf(stay);
  const out = {
    babies: Number(stay.babies || 0), babyBeds: Number(stay.babyBeds || 0), started: Boolean(phase && phase.started), cotsFree, sellsCots, unitCents: 0,
  };
  // The dry run reprices the stay: only when the offer holds (`/me` is polled), and never at the price of `/me`.
  if (!(out.babies > out.babyBeds) || out.started || !sellsCots || cotsFree < 1) return out;
  try {
    const now = new Date();
    const base = extraSale().__sale.restatedBase(stay.id, 'fiche');
    if (base.refused) return out;
    const preview = controller().performUpdate(stay.id, bodyWith(stay, out.babyBeds + 1), { dryRun: true, ...saleOptions(base, now) });
    if (preview && preview.status === 200) out.unitCents = Math.max(0, toCents(preview.row.finalPrice) - toCents(stay.finalPrice));
  } catch (error) {
    console.error('[babyBedOffer] preview failed', error);
    return { ...out, cotsFree: 0 };
  }
  return out;
}

const CLOSED = Object.freeze({ status: 409, body: { code: 'OFFER_CLOSED' } });
const ROLLBACK = Symbol('babyBedRollback');

// → { status, body, addedCents } — `addedCents` is what the write really added to the stay's price.
function add(reservationId, count, { label = null } = {}) {
  const stay = storedStay(reservationId);
  const asked = Number(count);
  if (!stay || !Number.isInteger(asked) || asked < 1) return { status: 400, body: { code: 'INVALID_COUNT' } };
  if (isComposed(stay)) return CLOSED;
  const left = cotsFreeOf(stay);
  if (asked > left) return { status: 409, body: { code: 'COTS_UNAVAILABLE', left } };
  const before = Number(stay.babyBeds || 0);
  let result = null;
  try {
    database().transaction(() => {
      const base = extraSale().__sale.restatedBase(stay.id, 'fiche');
      if (base.refused) { result = base.refused; throw ROLLBACK; }
      result = controller().performUpdate(stay.id, complementBody(stay, before + asked), saleOptions(base, new Date()));
      if (result.status !== 200) throw ROLLBACK;
      // The save may re-derive the cots (a composition, a plugin): « booked » is said only of what is stored.
      if (Number(reservations().getByIdWithDetails(stay.id).babyBeds || 0) !== before + asked) { result = CLOSED; throw ROLLBACK; }
    })();
  } catch (error) {
    if (error !== ROLLBACK) throw error;
    return result;
  }
  const addedCents = toCents(reservations().getByIdWithDetails(stay.id).finalPrice) - toCents(stay.finalPrice);
  if (label) reservations().addHistoryEntry(stay.id, 'update', [{ field: 'source', label: 'Origine', from: null, to: String(label) }]);
  return { ...result, addedCents };
}

module.exports = { facts, add };
