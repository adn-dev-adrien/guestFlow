/**
 * The Studio subject registry (specs/guest-app/guest-app-studio-subject-interface.md rules 1, 2, 5): what a plugin — or the
 * core, through `registerCore` — declares with `ctx.studioSubject(declaration)` so that its places and settings appear in the
 * Studio. A subject is live while its owner is: a plugin's through `registry.isLive`, the core's always.
 *
 * Pure bookkeeping: the Studio's engine (guest-app) reads `listLive()` and `get(type)`; nothing here knows a screen.
 */

const registry = require('./registry');

const TYPE = /^[a-z][a-z0-9-]{1,30}$/;
const SLUG = /^[a-z][a-z0-9-]{1,30}$/;
const GROUPS = Object.freeze(['places', 'settings']);
const CAPABILITIES = Object.freeze(['booklet', 'shop', 'smartHome']);
const CARD_KINDS = Object.freeze(['stay', 'session']);
const CORE = 'core';

// Rule 14 — the closed icon set the Studio and the guest app share: the guest app's own `Icon` names (apps/guest/src/components/Icon),
// plus the four names the Studio's screens need and the guest app never draws.
const ICONS = Object.freeze([
  'home', 'booklet', 'shop', 'orders', 'gate', 'wifi', 'wifiOff', 'bath', 'soliomap', 'places', 'contacts', 'ext', 'lock', 'sun', 'moon', 'back',
  'chev', 'chevDown', 'plus', 'minus', 'trash', 'x', 'search', 'check', 'clock', 'info', 'alert', 'cloudoff', 'gift', 'card', 'copy', 'phone', 'chat',
  'mail', 'pin', 'share', 'qr', 'locate', 'nav', 'smartHome', 'light', 'radiator', 'snowflake', 'rain', 'power', 'humidity', 'wind', 'gridOut', 'gridIn',
  'modules', 'photos', 'application', 'service',
]);

const core = new Map();

const fail = (prefix, member, message) => new Error(`${prefix} studio subject: ${member} ${message}`);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isFn = (v) => typeof v === 'function';

/** Rule 2 — the declaration, checked member by member; the offending one is named. Returns the declaration, frozen shallowly. */
function validateDeclaration(declaration, prefix = '[studio]') {
  const d = declaration;
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw fail(prefix, 'declaration', 'must be an object');
  if (!TYPE.test(String(d.type || ''))) throw fail(prefix, 'type', 'must be a key like "lodging" (^[a-z][a-z0-9-]{1,30}$)');
  if (!SLUG.test(String(d.slug || ''))) throw fail(prefix, `"${d.type}" slug`, 'must be a URL segment like "logement"');
  if (!d.label || !isText(d.label.one) || !isText(d.label.many)) throw fail(prefix, `"${d.type}" label`, 'needs { one, many }');
  if (!ICONS.includes(d.icon)) throw fail(prefix, `"${d.type}" icon`, `"${d.icon}" is not in the Studio's icon set`);
  if (!GROUPS.includes(d.group)) throw fail(prefix, `"${d.type}" group`, 'must be "places" or "settings"');
  if (!Number.isInteger(d.order)) throw fail(prefix, `"${d.type}" order`, 'must be an integer');
  if (d.singleton !== undefined && typeof d.singleton !== 'boolean') throw fail(prefix, `"${d.type}" singleton`, 'must be a boolean');
  if (!d.singleton && !isFn(d.instances)) throw fail(prefix, `"${d.type}" instances`, 'must be a function unless the subject is a singleton');
  if (d.instances !== undefined && !isFn(d.instances)) throw fail(prefix, `"${d.type}" instances`, 'must be a function');
  if (d.facts !== undefined && !isFn(d.facts)) throw fail(prefix, `"${d.type}" facts`, 'must be a function');
  if (d.validate !== undefined && !isFn(d.validate)) throw fail(prefix, `"${d.type}" validate`, 'must be a function');
  if (d.store !== undefined && (!d.store || !isFn(d.store.read) || !isFn(d.store.write))) throw fail(prefix, `"${d.type}" store`, 'needs { read, write }');
  if (d.capabilities !== undefined && (!Array.isArray(d.capabilities) || d.capabilities.some((c) => !CAPABILITIES.includes(c)))) {
    throw fail(prefix, `"${d.type}" capabilities`, `must be a subset of ${CAPABILITIES.join(', ')}`);
  }
  if (d.screens !== undefined) {
    const bad = !Array.isArray(d.screens) || d.screens.some((s) => !s || !isText(s.key) || !Array.isArray(s.sections));
    if (bad) throw fail(prefix, `"${d.type}" screens`, 'must be a list of { key, sections[] }');
  }
  if (d.group === 'places') {
    if (d.singleton) throw fail(prefix, `"${d.type}" singleton`, 'a place subject lists instances');
    if (!d.card || !CARD_KINDS.includes(d.card.kind) || !isFn(d.card.sample)) throw fail(prefix, `"${d.type}" card`, 'needs { kind: "stay" | "session", sample(id, lang) }');
    const m = d.modules;
    const keys = (list) => Array.isArray(list) && list.every(isText);
    if (!m || !keys(m.offered) || !m.offered.length || !keys(m.locked || []) || !keys(m.tiles || [])) throw fail(prefix, `"${d.type}" modules`, 'needs { offered[], locked[], tiles[] }');
    if ([...(m.locked || []), ...(m.tiles || [])].some((k) => !m.offered.includes(k))) throw fail(prefix, `"${d.type}" modules`, 'locked and tiles must be offered keys');
  }
  return d;
}

const takenError = (prefix, type, owner) => Object.assign(
  new Error(`${prefix} STUDIO_SUBJECT_TAKEN: the studio subject "${type}" is already declared by ${owner}`),
  { code: 'STUDIO_SUBJECT_TAKEN' },
);

/** Which owner holds `type` now (declared, live or not): `core`, a plugin id, or null. A plugin's own id is skipped when `except` names it. */
function ownerOf(type, except = null) {
  if (core.has(type)) return CORE;
  const other = registry.all().find((r) => r.id !== except && (r.studioSubjects || []).some((s) => s.type === type));
  return other ? other.id : null;
}

/** `ctx.studioSubject` — one declaration of a plugin. Throws, naming the member, when it is malformed; `STUDIO_SUBJECT_TAKEN` when the type is another owner's. */
function declare(record, prefix, declaration) {
  const checked = validateDeclaration(declaration, prefix);
  const owner = ownerOf(checked.type, record.id);
  if (owner) throw takenError(prefix, checked.type, owner);
  if (record.studioSubjects.some((s) => s.type === checked.type)) throw takenError(prefix, checked.type, record.id);
  record.studioSubjects.push(checked);
}

/** The core's own subject, through the same checks. Registering the core's type again replaces it (the boot runs once; a suite may run it twice). */
function registerCore(declaration) {
  const checked = validateDeclaration(declaration, '[core]');
  const owner = ownerOf(checked.type);
  if (owner && owner !== CORE) throw takenError('[core]', checked.type, owner);
  core.set(checked.type, checked);
}

/** Every subject whose owner is live, with its owner. */
function listLive() {
  const fromCore = [...core.values()].map((s) => ({ ...s, owner: CORE }));
  const fromPlugins = registry.all().filter((r) => registry.isLive(r.id)).flatMap((r) => (r.studioSubjects || []).map((s) => ({ ...s, owner: r.id })));
  return [...fromCore, ...fromPlugins];
}

/** The live subject of this type, or null (a subject whose plugin is off is not found: rule 1). */
const get = (type) => listLive().find((s) => s.type === type) || null;

/** The subject of this type whatever its owner's state — to tell « switched off » from « never declared ». */
function declared(type) {
  if (core.has(type)) return core.get(type);
  const holder = registry.all().find((r) => (r.studioSubjects || []).some((s) => s.type === type));
  return holder ? holder.studioSubjects.find((s) => s.type === type) : null;
}

const resetCore = () => core.clear();

module.exports = {
  CAPABILITIES, ICONS, declare, declared, get, listLive, ownerOf, registerCore, resetCore, validateDeclaration,
};
