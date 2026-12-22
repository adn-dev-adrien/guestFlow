/**
 * The cot a guest books from « Mon séjour » (specs/guest-app/guest-app-baby-bed-offer.md rules 2, 4, 5): the facts the offer is judged on, and the write.
 *
 *   facts(reservationId)                    → null (no live reservation) or { babies, babyBeds, started, cotsFree, sellsCots, unitCents }
 *   add(reservationId, count, { label })    → { status, body } — `count` more cots through the fiche's own save (reprice, held stock, supplement line, history)
 *
 * `unitCents` is what the fiche bills ONE more cot for the stay (a dry run of the save, so a price override, the Booking exemption and a grandfathered
 * stay answer as the fiche does). `add` judges the stock at write time and writes nothing when it refuses.
 */
const { toCents } = require('../../../shared/money');
const { findBabyBedOption } = require('../../catalogue/utils/babyBedSupplement');
const { getApplicableOptions } = require('../ports/catalogueProvider');

const database = () => require('../../../database');
const reservations = () => require('../models/reservationsModel');
const controller = () => require('../controllers/reservationsController');
const stayClock = () => require('../models/stayClockModel');
const staySeams = () => require('./staySeams');
const { storedBody } = require('./stayOrderLines');

function storedStay(reservationId) {
  const stay = reservations().getByIdWithDetails(Number(reservationId));
  return stay && stay.kind === 'reservation' ? stay : null;
}

// The cots still free for the nights, the ones the stay already holds counted as taken: what it may add. A composed stay draws on the stock of every property it occupies
// (domain-privatization rule 30), as the fiche's save does.
function cotsFreeOf(stay) {
  const composed = staySeams().stockPropertyIdsOf({ id: stay.id });
  return reservations().getBabyBedAvailability(composed || stay.propertyId, stay.startDate, stay.endDate, null);
}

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
  let unitCents = 0;
  if (sellsCots && cotsFree > 0) {
    const preview = controller().performUpdate(stay.id, bodyWith(stay, Number(stay.babyBeds || 0) + 1), { dryRun: true });
    if (preview && preview.status === 200) unitCents = Math.max(0, toCents(preview.row.finalPrice) - toCents(stay.finalPrice));
  }
  return {
    babies: Number(stay.babies || 0), babyBeds: Number(stay.babyBeds || 0), started: Boolean(phase && phase.started), cotsFree, sellsCots, unitCents,
  };
}

function add(reservationId, count, { label = null } = {}) {
  const stay = storedStay(reservationId);
  const asked = Number(count);
  if (!stay || !Number.isInteger(asked) || asked < 1) return { status: 400, body: { code: 'INVALID_COUNT' } };
  const left = cotsFreeOf(stay);
  if (asked > left) return { status: 409, body: { code: 'COTS_UNAVAILABLE', left } };
  const result = controller().performUpdate(stay.id, complementBody(stay, Number(stay.babyBeds || 0) + asked));
  if (result.status === 200 && label) {
    reservations().addHistoryEntry(stay.id, 'update', [{ field: 'source', label: 'Origine', from: null, to: String(label) }]);
  }
  return result;
}

module.exports = { facts, add };
