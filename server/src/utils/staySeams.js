/**
 * Core side of the stay seams a live plugin declared (specs/reservations/domain-privatization.md, SDK 2.41.0): `staySave` (run inside the
 * fiche save), `touristTaxSplit` and `devisConversion`. Each is asked only while its plugin is live, and each answers "nothing to do" otherwise.
 */

const registry = require('../plugins/sdk/registry');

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
function normalizeAndValidate(body, existing) {
  const hooks = saveHooksFor(body);
  if (!hooks) return { body };
  const normalized = hooks.normalize(body, existing) || body;
  const refusals = hooks.validate(normalized, existing) || [];
  return refusals.length ? { refusals } : { body: normalized };
}

function persist(reservationId, body, quote, tx) {
  const hooks = saveHooksFor(body);
  if (hooks) hooks.persist(Number(reservationId), body, quote, tx);
}

// `(reservationId) → [{ propertyId, propertyName, adults, children, teens, babies, share }] | null`
function touristTaxSplitOf(reservationId) {
  const record = liveRecord('touristTaxSplit');
  if (!record) return null;
  const rows = record.touristTaxSplit(Number(reservationId));
  return Array.isArray(rows) && rows.length ? rows : null;
}

// « Déclaré » of one property row of a split stay, kept by the plugin: → the stamp now stored (null when unticked), or undefined when no plugin keeps it.
function markSplitDeclared(reservationId, propertyId, declared) {
  const record = liveRecord('touristTaxSplitMark');
  if (!record) return undefined;
  return record.touristTaxSplitMark(Number(reservationId), Number(propertyId), Boolean(declared)) || null;
}

// → null | { status, code, error, details } — the plugin's refusal of a devis conversion.
function conversionRefusal(devisRow) {
  const record = liveRecord('devisConversion');
  return record ? record.devisConversion.refuse(devisRow) || null : null;
}

// The plugin's rows follow the fiche when a conversion inserts a NEW reservation id (inside the caller's transaction).
function carryOnConversion(fromId, toId) {
  const record = liveRecord('devisConversion');
  if (record) record.devisConversion.carry(Number(fromId), Number(toId));
}

module.exports = {
  saveHooksFor, refusesComposition, normalizeAndValidate, persist, touristTaxSplitOf, markSplitDeclared, conversionRefusal, carryOnConversion,
};
