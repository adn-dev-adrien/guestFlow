/**
 * The « Mon bain » space of an hourly resource sold outside a stay (specs/guest-app/guest-app-bath-session-access.md rules 1, 9, 11, 12, 20): the switch, the modules, the home
 * photo, the contacts, the pages of its own booklet and the two website addresses of the ended screen. The values live in `guest_app_subject_values` (type `bath`,
 * specs/guest-app/guest-app-studio-subject-interface.md rules 24, 27), read through `subjectValuesModel`; the table `guest_app_bath_spaces` is no longer read.
 *
 * A space reads as a *lodging* wherever the guest app shares its code (the booklet, the shop's catalogue judge, the session's module gate): `propertyId` is `-resourceId`, a scope no
 * property ever has, which keeps the booklet's placements and published versions (`propertyId` columns) one mechanism for both.
 */

const createSubjectValuesModel = require('./subjectValuesModel');
const { guestContactsOf } = require('../establishmentFacts');

const TYPE = 'bath';

const parseJson = (text) => {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
};

/** A space exists for the Studio and works for a guest only while its resource is sold outside a stay (guest-app-studio-subject-interface rule 30). */
const SOLD_OUTSIDE = "priceType = 'per_hour' AND sellableExternally = 1";

const isUrl = (value) => typeof value === 'string' && /^https:\/\/[^\s]{1,300}$/.test(value);

/** The scope id the booklet and the shop use for a resource's space. */
const scopeOf = (resourceId) => -Number(resourceId);
const resourceOfScope = (scope) => (Number(scope) < 0 ? -Number(scope) : null);

function createBathSpacesModel(db) {
  const subjectValues = createSubjectValuesModel(db);
  const resourceOf = (resourceId) => db.prepare("SELECT id, name FROM read_resources WHERE id = ? AND priceType = 'per_hour'").get(Number(resourceId)) || null;
  const valuesOf = (resourceId) => subjectValues.read(TYPE, resourceId);

  function toSpace(resource, values, contacts) {
    return {
      resourceId: Number(resource.id),
      propertyId: scopeOf(resource.id),
      kind: 'bath',
      enabled: Boolean(values.enabled),
      name: resource.name,
      slug: '',
      heroMediaId: values.heroMediaId || null,
      modules: Array.isArray(values.modules) ? values.modules : null,
      wifi: { available: false, network: '', password: '', note: '' },
      contacts,
      giftUrl: values.giftUrl || '',
      bookUrl: values.bookUrl || '',
    };
  }

  /** Every hourly resource sold outside a stay, with its space (off when it has none). */
  function listAll() {
    const values = subjectValues.all(TYPE);
    const contacts = guestContactsOf(db);
    return db.prepare(`SELECT id, name FROM read_resources WHERE ${SOLD_OUTSIDE} ORDER BY name`).all()
      .map((resource) => toSpace(resource, values.get(String(resource.id)) || {}, contacts));
  }

  /** The switched-on spaces, in the Studio's order (by name): what a demo session can show (specs/guest-app/guest-app-demo-mode.md rule 24). */
  function listEnabled() {
    const values = subjectValues.all(TYPE);
    const contacts = guestContactsOf(db);
    return db.prepare(`SELECT id, name FROM read_resources WHERE ${SOLD_OUTSIDE} ORDER BY name, id`).all()
      .filter((resource) => (values.get(String(resource.id)) || {}).enabled)
      .map((resource) => toSpace(resource, values.get(String(resource.id)), contacts));
  }

  function get(resourceId) {
    const resource = resourceOf(resourceId);
    return resource ? toSpace(resource, valuesOf(resourceId), guestContactsOf(db)) : null;
  }

  /** The space of a resource when it is switched on, else null. */
  function findEnabled(resourceId) {
    const resource = db.prepare(`SELECT id, name FROM read_resources WHERE id = ? AND ${SOLD_OUTSIDE}`).get(Number(resourceId));
    const space = resource ? toSpace(resource, valuesOf(resourceId), guestContactsOf(db)) : null;
    return space && space.enabled ? space : null;
  }

  const exists = (resourceId) => Boolean(resourceOf(resourceId));

  /** Writes what the patch names and keeps the rest. */
  function save(resourceId, patch, at) {
    return db.transaction(() => {
      const current = valuesOf(resourceId);
      const urlOf = (key) => (patch[key] === undefined ? (current[key] || null) : (patch[key] || null));
      subjectValues.replace(TYPE, resourceId, {
        ...current,
        enabled: patch.enabled === undefined ? Boolean(current.enabled) : Boolean(patch.enabled),
        modules: patch.modules === undefined ? (current.modules ?? null) : patch.modules,
        heroMediaId: patch.heroMediaId === undefined ? (current.heroMediaId || null) : patch.heroMediaId,
        giftUrl: urlOf('giftUrl'),
        bookUrl: urlOf('bookUrl'),
      }, at);
      // Mirror into the former table until it is dropped (spec rule 25: one release later), so going back to the previous release reads the same space.
      const next = valuesOf(resourceId);
      // `contactsJson` keeps what it holds: the contacts are the core settings' now (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 18).
      const kept = db.prepare('SELECT contactsJson FROM guest_app_bath_spaces WHERE resourceId = ?').get(Number(resourceId));
      db.prepare(`INSERT OR REPLACE INTO guest_app_bath_spaces (resourceId, enabled, modulesJson, heroMediaId, giftUrl, bookUrl, contactsJson, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(Number(resourceId), next.enabled ? 1 : 0, next.modules ? JSON.stringify(next.modules) : null, next.heroMediaId || null,
        next.giftUrl || null, next.bookUrl || null, kept && kept.contactsJson ? kept.contactsJson : '[]', (at || new Date()).toISOString());
      return get(resourceId);
    })();
  }

  /** The number of pages in the space's last published booklet — what a guest can read, and the module's prerequisite. */
  function publishedPages(resourceId) {
    const row = db.prepare('SELECT snapshotJson FROM guest_booklet_versions WHERE propertyId = ? ORDER BY id DESC LIMIT 1').get(scopeOf(resourceId));
    const snapshot = row ? parseJson(row.snapshotJson) : null;
    return snapshot && Array.isArray(snapshot.pages) ? snapshot.pages.length : 0;
  }

  /** The items of the shop the resource's proposed options and the app's sell switch agree on, see `bathShop.js`. */
  return {
    exists, findEnabled, get, listAll, listEnabled, publishedPages, save,
  };
}

module.exports = createBathSpacesModel;
module.exports.isUrl = isUrl;
module.exports.scopeOf = scopeOf;
module.exports.resourceOfScope = resourceOfScope;
