/**
 * `guest_app_bath_spaces` — the « Mon bain » space of an hourly resource sold outside a stay (specs/guest-app/guest-app-bath-session-access.md rules 1, 9, 11, 12, 20): the switch,
 * the modules, the home photo, the pages of its own booklet and the two website addresses of the ended screen.
 *
 * A space reads as a *lodging* wherever the guest app shares its code (the booklet, the shop's catalogue judge, the session's module gate): `propertyId` is `-resourceId`, a scope no
 * property ever has, which keeps the booklet's placements and published versions (`propertyId` columns) one mechanism for both.
 */

const parseJson = (text) => {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
};

const isUrl = (value) => typeof value === 'string' && /^https:\/\/[^\s]{1,300}$/.test(value);

/** The scope id the booklet and the shop use for a resource's space. */
const scopeOf = (resourceId) => -Number(resourceId);
const resourceOfScope = (scope) => (Number(scope) < 0 ? -Number(scope) : null);

function createBathSpacesModel(db) {
  const resourceOf = (resourceId) => db.prepare("SELECT id, name FROM resources WHERE id = ? AND priceType = 'per_hour'").get(Number(resourceId)) || null;
  const rowOf = (resourceId) => db.prepare('SELECT * FROM guest_app_bath_spaces WHERE resourceId = ?').get(Number(resourceId)) || null;

  function toSpace(resource, row) {
    return {
      resourceId: Number(resource.id),
      propertyId: scopeOf(resource.id),
      kind: 'bath',
      enabled: Boolean(row && row.enabled),
      name: resource.name,
      slug: '',
      heroMediaId: (row && row.heroMediaId) || null,
      modules: row ? parseJson(row.modulesJson) : null,
      wifi: { available: false, network: '', password: '', note: '' },
      contacts: (row && parseJson(row.contactsJson)) || [],
      giftUrl: (row && row.giftUrl) || '',
      bookUrl: (row && row.bookUrl) || '',
    };
  }

  /** Every hourly resource sold outside a stay, with its space (off when it has none). */
  function listAll() {
    const rows = new Map(db.prepare('SELECT * FROM guest_app_bath_spaces').all().map((row) => [Number(row.resourceId), row]));
    return db.prepare("SELECT id, name FROM resources WHERE priceType = 'per_hour' AND sellableExternally = 1 ORDER BY name").all()
      .map((resource) => toSpace(resource, rows.get(Number(resource.id)) || null));
  }

  /** The switched-on spaces, in the Studio's order (by name): what a demo session can show (specs/guest-app/guest-app-demo-mode.md rule 24). */
  const listEnabled = () => db.prepare(`SELECT r.id AS id, r.name AS name, s.* FROM guest_app_bath_spaces s JOIN resources r ON r.id = s.resourceId AND r.priceType = 'per_hour'
    WHERE s.enabled = 1 ORDER BY r.name, r.id`).all().map((row) => toSpace({ id: row.id, name: row.name }, row));

  function get(resourceId) {
    const resource = resourceOf(resourceId);
    return resource ? toSpace(resource, rowOf(resourceId)) : null;
  }

  /** The space of a resource when it is switched on, else null. */
  function findEnabled(resourceId) {
    const space = get(resourceId);
    return space && space.enabled ? space : null;
  }

  const exists = (resourceId) => Boolean(resourceOf(resourceId));

  /** Writes what the patch names and keeps the rest. */
  function save(resourceId, patch, at) {
    return db.transaction(() => {
      const current = rowOf(resourceId) || {};
      const next = {
        enabled: patch.enabled === undefined ? current.enabled || 0 : (patch.enabled ? 1 : 0),
        modulesJson: patch.modules === undefined ? current.modulesJson || null : JSON.stringify(patch.modules),
        heroMediaId: patch.heroMediaId === undefined ? current.heroMediaId || null : patch.heroMediaId,
        giftUrl: patch.giftUrl === undefined ? current.giftUrl || null : (patch.giftUrl || null),
        bookUrl: patch.bookUrl === undefined ? current.bookUrl || null : (patch.bookUrl || null),
        contactsJson: patch.contacts === undefined ? current.contactsJson || null : JSON.stringify(patch.contacts),
      };
      db.prepare(`INSERT OR REPLACE INTO guest_app_bath_spaces (resourceId, enabled, modulesJson, heroMediaId, giftUrl, bookUrl, contactsJson, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(Number(resourceId), next.enabled, next.modulesJson, next.heroMediaId, next.giftUrl, next.bookUrl, next.contactsJson, at.toISOString());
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
