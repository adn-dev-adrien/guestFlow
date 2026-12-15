/**
 * The stay composer a live plugin declared with `ctx.stayComposer(...)` (specs/reservations/domain-privatization.md, SDK 2.41.0): a stay
 * that spans several properties is composed BEFORE the pure pricing pipeline, which then prices its nights, its extra-guest surcharge and
 * its tourist tax from what the composer answered instead of from one property's tariff.
 *
 * A composed stay is `{ nightly, touristTax, schedule?, composition }`:
 *   nightly       [{ date, price, seasonLabel?, pricingMode? }] — one entry per night, the sum of the stay (properties, extra beds)
 *   touristTax    { total, perProperty: [{ propertyId, propertyName, adults, children, teens, babies, share }] }
 *   schedule      { depositPercent?, depositEnabled?, depositDueDays?, balanceDaysBefore? } | undefined — replaces the property's schedule settings
 *   composition   what the quote carries under `quote.composition` (the plugin's own detail: lines, info, display…)
 * A composer may also answer `displayOf(db, ids)`, `scheduleOf(db, reservationId)` and `composes(db, reservationId)` (whether a stored fiche is a stay it composes), and
 * name `unavailableMessage`, the sentence a save of such a fiche is refused with while the plugin is off.
 * No live composer, or one that answers null (not a composed stay), leaves the stay to the one-property engine. A composer is never asked
 * about the parts it prices itself (`input.stayCompositionPart`): it prices them through the same engine.
 */

const { registry } = require('../../settings/ports/pluginHost');

function liveComposer() {
  const record = registry.all().find((r) => r.stayComposer && registry.isLive(r.id));
  return record ? record.stayComposer : null;
}

function composeStay(db, input) {
  if (!input || input.stayCompositionPart) return null;
  const composer = liveComposer();
  if (!composer) return null;
  return composer.compose({ db, input }) || null;
}

// `(db, ids) → Map(reservationId → { propertyLabel })` — what the lists print as the property of a composed stay (rule 23).
function displayOf(db, ids) {
  const composer = liveComposer();
  if (!composer || typeof composer.displayOf !== 'function') return new Map();
  return composer.displayOf(db, ids) || new Map();
}

// Rule 23 — the rows of a list (`{ id, propertyName }`, or `{ <idKey>, propertyName }`) with a composed stay's property named as its composer does (« Domaine entier »).
function withComposedPropertyLabel(db, rows, idKey = 'id') {
  if (!liveComposer() || !Array.isArray(rows) || rows.length === 0) return rows;
  const labels = displayOf(db, rows.map((row) => row[idKey]));
  if (labels.size === 0) return rows;
  return rows.map((row) => (labels.has(Number(row[idKey])) ? { ...row, propertyName: labels.get(Number(row[idKey])).propertyLabel } : row));
}

// The display of ONE composed stay, for the readers that hold no database (the e-mail context): null when the stay is a plain one or no composer is live.
function displayOfStay(reservationId) {
  const composer = liveComposer();
  if (!composer || typeof composer.displayOf !== 'function' || !Number(reservationId)) return null;
  const id = Number(reservationId);
  return (composer.displayOf(require('../../../database'), [id]) || new Map()).get(id) || null;
}

// The payment-schedule settings a composed stay owns (rule 20), or null when the stay is a plain one.
function scheduleOf(db, reservationId) {
  const composer = liveComposer();
  if (!composer || typeof composer.scheduleOf !== 'function') return null;
  return composer.scheduleOf(db, Number(reservationId)) || null;
}

// Whether a stored fiche is a stay a plugin composes (its guests are placed per property, not against its lead property's capacity).
function composes(db, reservationId) {
  const composer = liveComposer();
  if (!composer || typeof composer.composes !== 'function' || !reservationId) return false;
  return Boolean(composer.composes(db, Number(reservationId)));
}

// A composer that is registered but not live (its plugin is off): the sentence a save of a fiche it composes is refused with, or null when the fiche is not one.
// A fiche keeps its stored figures while its plugin is off — nothing may re-price it as a one-property stay.
function unavailableMessageOf(db, reservationId) {
  if (!reservationId) return null;
  const record = registry.all().find((r) => r.stayComposer && !registry.isLive(r.id) && typeof r.stayComposer.composes === 'function');
  if (!record) return null;
  try {
    return record.stayComposer.composes(db, Number(reservationId))
      ? record.stayComposer.unavailableMessage || 'Le module qui gère ce séjour est désactivé : cette fiche ne peut pas être modifiée.'
      : null;
  } catch {
    return null;
  }
}

/**
 * Multi-property-stays rule 19 — the caution a composed stay asks, live from its properties (the sum of the chosen or occupied ones): → a number, or null when the
 * stay is a plain one (the property's own `defaultCautionAmount` applies).
 */
function cautionDefaultOf(db, reservationId, { announced = false } = {}) {
  const composer = liveComposer();
  if (!composer || typeof composer.cautionOf !== 'function' || !Number(reservationId)) return null;
  const amount = composer.cautionOf(db, Number(reservationId), { announced });
  return Number.isFinite(amount) ? amount : null;
}

// `cautionDefaultOf` for the readers that hold no database (the e-mail context), as the e-mails announce it (multi-property-stays rule 37): null when the stay is a plain one or no composer is live.
function cautionOfStay(reservationId) {
  return Number(reservationId) ? cautionDefaultOf(require('../../../database'), reservationId, { announced: true }) : null;
}

/**
 * Rules 8, 21 of the privatization — the arrival the event's clock starts from: the latest default check-in of the properties a composed stay spans. → `HH:MM`, or null
 * when the stay is a plain one or no composer is live (the lead property's own default check-in applies).
 */
function defaultCheckInOfStay(db, reservationId) {
  const composer = liveComposer();
  if (!composer || typeof composer.defaultCheckInOf !== 'function' || !Number(reservationId)) return null;
  return composer.defaultCheckInOf(db, Number(reservationId)) || null;
}

/**
 * The `property` a schedule is read from (`depositPercent`, `depositEnabled`, `depositDueDays`, `balanceDaysBefore`), with the schedule of a composed
 * stay laid over it (rule 20): the property itself for a plain stay. `row` is the fiche's row (`id` is what is asked); `db` may be null where the caller
 * has none — a composer reads its own database.
 */
function stayScheduleSettings(db, row, property) {
  const schedule = row && row.id ? scheduleOf(db, row.id) : null;
  return schedule ? { ...property, ...schedule } : property;
}

module.exports = { composeStay, displayOf, displayOfStay, withComposedPropertyLabel, scheduleOf, composes, unavailableMessageOf, stayScheduleSettings, cautionDefaultOf, cautionOfStay, defaultCheckInOfStay };
