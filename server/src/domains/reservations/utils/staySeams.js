/**
 * Core side of the stay seams a live plugin declared (specs/reservations/domain-privatization.md, SDK 2.41.0): `staySave` (run inside the
 * fiche save), `touristTaxSplit` and `devisConversion`. Each is asked only while its plugin is live, and each answers "nothing to do" otherwise.
 */

const { registry } = require('../../settings/ports/pluginHost');
const { composes, unavailableMessageOf } = require('../../catalogue/utils/stayComposers');
const staySeamsModel = require('../models/staySeamsModel');

const liveRecord = (field) => registry.all().find((r) => r[field] && registry.isLive(r.id)) || null;

// The plugin whose composition a fiche body carries (`body.stayComposition.plugin`), or null.
function saveHooksFor(body) {
  const plugin = body && body.stayComposition && body.stayComposition.plugin;
  if (!plugin) return null;
  const record = registry.get(plugin);
  return record && record.staySave && registry.isLive(plugin) ? record.staySave : null;
}

// `body.stayComposition` naming a plugin that is not live is refused, never silently saved as a one-property stay.
function refusesComposition(body) {
  return Boolean(body && body.stayComposition && body.stayComposition.plugin && !saveHooksFor(body));
}

// → the body to save (the plugin's own columns set), or `{ refusals }` when the plugin refuses it.
// `context.kind` = 'devis' when a quote is being saved: the plugin judges a devis on the own channel only (grouped-platform-listings rule 14).
function judgedBy(hooks, body, existing, context = {}) {
  const normalized = hooks.normalize(body, existing) || body;
  const refusals = hooks.validate(normalized, existing, context) || [];
  return refusals.length ? { refusals } : { body: normalized };
}

function normalizeAndValidate(body, existing, context = {}) {
  const hooks = saveHooksFor(body);
  return hooks ? judgedBy(hooks, body, existing, context) : { body };
}

const NOT_AVAILABLE = 'Ce type de séjour n’est pas disponible : le plugin qui le gère est désactivé.';

/**
 * What a fiche save does first with a body that carries a `stayComposition`: → `{ body }` (the plugin's columns set), or `{ refusal }` shaped as the saves
 * answer a refusal — `{ error, status: 400, code, field, refusals }`, the first refusal named and all of them listed.
 */
function judge(body, existing, context = {}) {
  if (!body) return { body };
  const off = existing && existing.id ? unavailableMessageOf(require('../../../database'), existing.id) : null;
  if (off) return { refusal: { error: off, status: 400, code: 'STAY_COMPOSITION_UNAVAILABLE' } };
  if (!body.stayComposition) return judgeAgainstStored(body, existing, context);
  if (refusesComposition(body)) return { refusal: { error: NOT_AVAILABLE, status: 400, code: 'STAY_COMPOSITION_UNAVAILABLE' } };
  return refusalOf(normalizeAndValidate(body, existing, context));
}

/**
 * Rule 33 — a write that stores a figure of the fiche outside its save (a plan gesture, the SAS commit) is refused while the plugin that composes the stay is off:
 * → `{ status: 400, code, error }`, or null. Reads are never refused.
 */
function writeRefusal(database, reservationId) {
  const error = unavailableMessageOf(database, reservationId);
  return error ? { status: 400, code: 'STAY_COMPOSITION_UNAVAILABLE', error } : null;
}

function refusalOf(judged) {
  if (!judged.refusals) return { body: judged.body };
  const [first] = judged.refusals;
  return {
    refusal: {
      error: first.message, status: 400, code: first.code, field: first.field, refusals: judged.refusals,
    },
  };
}

// A save of a stored composed fiche that carries no composition (a party edited alone, a property switched, a time) keeps the placement it stored: the party it
// names is judged against that placement and the fiche stays filed under its lead property. What the body leaves out is the stored fiche's.
function judgeAgainstStored(body, existing, context = {}) {
  const hooks = composedHooksOf(existing);
  if (!hooks) return { body };
  const filled = { ...body };
  ['adults', 'children', 'babies', 'checkInTime', 'checkOutTime'].forEach((key) => {
    if (filled[key] == null || filled[key] === '') filled[key] = existing[key];
  });
  return refusalOf(judgedBy(hooks, filled, existing, context));
}

// → the body with the plugin's own columns set, without judging it: what a live preview prices before the save refuses anything.
function normalized(body, existing) {
  const hooks = saveHooksFor(body);
  return hooks ? hooks.normalize(body, existing) || body : body;
}

// The save hooks of the live plugin that composes a STORED fiche: a save that carries no composition still concerns the placement it keeps.
function composedHooksOf(existing) {
  if (!existing || !existing.id) return null;
  const record = liveRecord('staySave');
  return record && composes(require('../../../database'), existing.id) ? record.staySave : null;
}

// → null | the plugin's refusal (status 409) of the dates of a composed reservation, asked of the plugin whose composition the body carries or the fiche stores.
function availabilityRefusal(body, existing) {
  const hooks = saveHooksFor(body) || composedHooksOf(existing);
  return hooks && typeof hooks.availability === 'function' ? hooks.availability(body, existing) || null : null;
}

// Rule 10 of domain-privatization — every property the composed stay of the body (or the stored fiche) stands on, for the devis guards run per property: → [propertyId] | null (a plain stay).
function propertyIdsOf(body, existing) {
  const hooks = saveHooksFor(body) || composedHooksOf(existing);
  const ids = hooks && typeof hooks.propertyIds === 'function' ? hooks.propertyIds(body || {}, existing) : null;
  return Array.isArray(ids) && ids.length ? ids : null;
}

// Rules 3, 17 — the composition a quote was built from is stored with the fiche, also when the save carries no `stayComposition` (a stored privatization
// re-priced against its stored composition): its per-property rows then follow the new dates instead of staying stale.
function persist(reservationId, body, quote, tx) {
  const hooks = saveHooksFor(body) || (quote && quote.composition ? composedHooksOf({ id: reservationId }) : null);
  if (hooks) hooks.persist(Number(reservationId), body, quote, tx);
}

// `(reservationId) → [{ propertyId, propertyName, adults, children, teens, babies, share, price, declaredAt, declared }] | null` — `declared` = what the tick told: `{ shareCents, adults, children, babies, told, addedAt }`.
function touristTaxSplitOf(reservationId) {
  const record = liveRecord('touristTaxSplit');
  if (!record) return null;
  const rows = record.touristTaxSplit(Number(reservationId));
  return Array.isArray(rows) && rows.length ? rows : null;
}

// « Déclaré » of one property row of a split stay, kept by the plugin (`options.added`: its complement row's own tick, `options.toldCents`): → the stamp now stored (null when unticked), or undefined when no plugin keeps it.
function markSplitDeclared(reservationId, propertyId, declared, options = {}) {
  const record = liveRecord('touristTaxSplitMark');
  if (!record) return undefined;
  return record.touristTaxSplitMark(Number(reservationId), Number(propertyId), Boolean(declared), options) || null;
}

// → null | { status, code, error, details } — the plugin's refusal of a devis conversion.
function conversionRefusal(devisRow) {
  const record = liveRecord('devisConversion');
  return record ? record.devisConversion.refuse(devisRow) || null : null;
}

// Multi-property-stays rule 4 — the plugin's channel refusal of a devis CONVERSION (a composed devis stored on a named channel): → { status, code, error } | null.
// Kept apart from `conversionRefusal`, which the payment-link readers take as « dates taken ».
function conversionChannelRefusal(devisRow) {
  const record = liveRecord('devisConversion');
  return record ? record.devisConversion.refuse(devisRow, { channelOnly: true }) || null : null;
}

// Rule 29 of domain-privatization — a stored composed stay that a path other than the fiche save brings to `kind='reservation'` (a paid devis converted with
// `allowConflict`, « Rétablir » of a copy set aside) is judged on EVERY property of its composition, which the core's lead-property check does not see.
// → null | the plugin's 409 PRIVATIZATION_CONFLICTS refusal. `alsoExcludeId`: a stay the row may stand beside.
function storedConflictOf(row, { alsoExcludeId = null } = {}) {
  const record = liveRecord('devisConversion');
  return record ? record.devisConversion.refuse(row, { alsoExcludeId }) || null : null;
}

// Rule 30 of domain-privatization — the properties whose « Lit bébé » stock a stored composed row draws on when it becomes a stay: → [propertyId] | null.
function stockPropertyIdsOf(row) {
  const record = liveRecord('devisConversion');
  return record && typeof record.devisConversion.stockProperties === 'function' ? record.devisConversion.stockProperties(row) || null : null;
}

// Rule 10bis of domain-privatization — a devis whose plugin would refuse the conversion cannot be paid either: → that refusal, or null.
function conversionConflictOf(database, rowId) {
  if (!liveRecord('devisConversion')) return null;
  const row = staySeamsModel.findReservationsByIdAndKind(database, Number(rowId));
  return row ? conversionRefusal(row) : null;
}

// The plugin's rows follow the fiche when a conversion inserts a NEW reservation id (inside the caller's transaction).
function carryOnConversion(fromId, toId) {
  const record = liveRecord('devisConversion');
  if (record) record.devisConversion.carry(Number(fromId), Number(toId));
}

module.exports = {
  availabilityRefusal, propertyIdsOf, saveHooksFor, refusesComposition, normalizeAndValidate, normalized, judge, writeRefusal, persist, touristTaxSplitOf, markSplitDeclared, conversionRefusal, conversionChannelRefusal, storedConflictOf, stockPropertyIdsOf, conversionConflictOf, carryOnConversion, hasConversionRefusal: () => Boolean(liveRecord('devisConversion')),
};
