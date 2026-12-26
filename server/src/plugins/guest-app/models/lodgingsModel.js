/**
 * What each lodging shows its guests (specs/guest-app/guest-app.md rules 1, 11bis-11quater). The Studio's values — the switch, the home photo, the modules, the wifi, the
 * contacts — live in `guest_app_subject_values` (type `lodging`, specs/guest-app/guest-app-studio-subject-interface.md rules 24, 27), read through `subjectValuesModel`;
 * The contacts are not a Studio value any more: every lodging shows the core settings' list (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 3).
 * `guest_app_lodgings` keeps only what is not a Studio value: the lodging code and the booklet's seed mark. A property without values is off: a property created later
 * needs no event to start off.
 *
 * The lodging code is the capability a printed QR code carries: never logged, never returned over the admin
 * API here. The wifi password is shown to guests, but must not sit in clear in a backup: the values hold it encrypted.
 *
 * A factory: the plugin builds it on `ctx.db`, tests on an in-memory database.
 */

const crypto = require('crypto');
const sdk = require('../../sdk');
const createSubjectValuesModel = require('./subjectValuesModel');
const { guestContactsOf } = require('../establishmentFacts');

const { encrypt, safeDecrypt } = sdk.coreModule('encryption');
const { isOffered } = sdk.coreModule('resourceOffer');

const CODE_BYTES = 16;
const HOURLY = 'per_hour';

const generateLodgingCode = () => crypto.randomBytes(CODE_BYTES).toString('base64url');

/** « L'Estiva » → `l-estiva`: the property has no slug of its own (rule 15's `lodging=` parameter). */
function slugify(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// A password that no longer decrypts must not take the whole home down: the operator retypes it.
function readPassword(blob) {
  if (!blob) return '';
  const result = safeDecrypt(blob);
  return result.ok ? result.value : '';
}

const TYPE = 'lodging';

function createLodgingsModel(db) {
  const subjectValues = createSubjectValuesModel(db);
  const propertyOf = (propertyId) => db.prepare('SELECT id, name FROM read_properties WHERE id = ?').get(Number(propertyId)) || null;
  const rowOf = (propertyId) => db.prepare('SELECT * FROM guest_app_lodgings WHERE propertyId = ?').get(Number(propertyId)) || null;

  function toLodging(property, row, values, contacts) {
    const wifi = values.wifi || {};
    return {
      propertyId: property.id,
      enabled: Boolean(values.enabled),
      hasLodgingCode: Boolean(row && row.lodgingCode),
      name: property.name,
      slug: slugify(property.name),
      heroMediaId: values.heroMediaId || null,
      modules: Array.isArray(values.modules) ? values.modules : null,
      wifi: {
        available: Boolean(wifi.available),
        network: wifi.network || '',
        password: readPassword(wifi.passwordEncrypted),
        note: wifi.note || '',
      },
      contacts,
    };
  }

  /**
   * Rule 48 — every GuestFlow property, in GuestFlow's own order (by name, as its lodging list), its name read live:
   * a property added in GuestFlow is listed at once, off (rule 11quater), and its configuration needs no event.
   */
  function listAll() {
    const rows = new Map(db.prepare('SELECT * FROM guest_app_lodgings').all().map((row) => [Number(row.propertyId), row]));
    const values = subjectValues.all(TYPE);
    const contacts = guestContactsOf(db);
    return db.prepare('SELECT id, name FROM read_properties ORDER BY sortOrder, name COLLATE NOCASE, id').all()
      .map((property) => toLodging(property, rows.get(Number(property.id)) || null, values.get(String(property.id)) || {}, contacts));
  }

  const valuesOf = (propertyId) => subjectValues.read(TYPE, propertyId);

  /** specs/guest-app/guest-app-party-and-beds.md rule 11 — the lodging's bed plan (`{ floors }`), or null while none is declared. */
  const bedPlanOf = (propertyId) => valuesOf(propertyId).bedPlan || null;

  /** The Studio's two fields of rule 32, as stored. */
  const overflowValuesOf = (propertyId) => {
    const values = valuesOf(propertyId);
    return { overflowLodgingId: values.overflowLodgingId ? String(values.overflowLodgingId) : '', overflowDescription: values.overflowDescription || { fr: '', en: '' } };
  };

  /** Rule 32 — the overflow lodging the Studio names for this lodging: `{ propertyId, description: { fr, en } }`, or null. */
  function overflowOf(propertyId) {
    const values = valuesOf(propertyId);
    const target = Number(values.overflowLodgingId);
    if (!Number.isInteger(target) || target <= 0 || target === Number(propertyId) || !propertyOf(target)) return null;
    const description = values.overflowDescription || {};
    return { propertyId: target, description: { fr: description.fr || '', en: description.en || '' } };
  }

  function get(propertyId) {
    const property = propertyOf(propertyId);
    return property ? toLodging(property, rowOf(propertyId), valuesOf(propertyId), guestContactsOf(db)) : null;
  }

  /** Rule 11quater — a disabled lodging answers like an unknown code; so does a deleted property. */
  function findEnabledByCode(code) {
    const row = db.prepare('SELECT * FROM guest_app_lodgings WHERE lodgingCode = ?').get(String(code));
    const property = row && propertyOf(row.propertyId);
    return property && valuesOf(row.propertyId).enabled ? toLodging(property, row, valuesOf(row.propertyId), guestContactsOf(db)) : null;
  }

  function findEnabled(propertyId) {
    const lodging = get(propertyId);
    return lodging && lodging.enabled ? lodging : null;
  }

  /** Demo mode rules 7, 8 — the lodgings the app shows, in the Studio's order. */
  const listEnabled = () => listAll().filter((lodging) => lodging.enabled);

  /** Demo mode rule 5 — the lodging's own check-in and check-out times (the fictitious stay takes them). */
  function checkTimes(propertyId) {
    const row = db.prepare('SELECT defaultCheckIn, defaultCheckOut FROM read_properties WHERE id = ?').get(Number(propertyId)) || {};
    return { checkInTime: row.defaultCheckIn || null, checkOutTime: row.defaultCheckOut || null };
  }

  /**
   * Writes what the patch names and keeps the rest: the studio saves its screens one at a time. A wifi
   * patch without `password` keeps the stored one. The code is issued the first time a lodging is enabled,
   * and survives a disable, so the QR already printed works again.
   */
  function save(propertyId, patch) {
    const id = Number(propertyId);
    return db.transaction(() => {
      if (!propertyOf(id)) return null;
      const row = rowOf(id) || {};
      const stored = valuesOf(id);
      const enabled = patch.enabled === undefined ? Boolean(stored.enabled) : patch.enabled;
      const has = (key) => patch[key] !== undefined;
      const wifi = patch.wifi || {};
      const was = stored.wifi || {};
      const next = {
        ...stored,
        enabled,
        heroMediaId: has('heroMediaId') ? patch.heroMediaId : (stored.heroMediaId ?? null),
        modules: has('modules') ? patch.modules : (stored.modules ?? null),
        ...(has('bedPlan') ? { bedPlan: patch.bedPlan } : {}),
        ...(has('overflowLodgingId') ? { overflowLodgingId: patch.overflowLodgingId === '' ? null : Number(patch.overflowLodgingId) } : {}),
        ...(has('overflowDescription') ? { overflowDescription: patch.overflowDescription } : {}),
        wifi: patch.wifi ? {
          available: wifi.available !== undefined ? Boolean(wifi.available) : Boolean(was.available),
          network: wifi.network !== undefined ? wifi.network : (was.network ?? ''),
          passwordEncrypted: wifi.password !== undefined ? (encrypt(wifi.password) || null) : (was.passwordEncrypted ?? null),
          note: wifi.note !== undefined ? wifi.note : (was.note ?? ''),
        } : { available: Boolean(was.available), network: was.network ?? '', passwordEncrypted: was.passwordEncrypted ?? null, note: was.note ?? '' },
      };
      subjectValues.replace(TYPE, id, next);
      db.prepare(`
        INSERT INTO guest_app_lodgings (propertyId, lodgingCode, bookletSeededAt) VALUES (?, ?, ?)
        ON CONFLICT(propertyId) DO UPDATE SET lodgingCode = excluded.lodgingCode
      `).run(id, row.lodgingCode || (enabled ? generateLodgingCode() : null), row.bookletSeededAt ?? null);
      // Mirror into the former columns until they are dropped (spec rule 25: one release later), so going back to the previous release reads the same lodging.
      // `contactsJson` is left as it is: the contacts are the core settings' now (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 18).
      db.prepare(`UPDATE guest_app_lodgings SET enabled = ?, heroMediaId = ?, modulesJson = ?, wifiAvailable = ?, wifiNetwork = ?, wifiPasswordEncrypted = ?, wifiNote = ?
        WHERE propertyId = ?`).run(
        next.enabled ? 1 : 0, next.heroMediaId ?? null, next.modules ? JSON.stringify(next.modules) : null, next.wifi.available ? 1 : 0, next.wifi.network || null,
        next.wifi.passwordEncrypted || null, next.wifi.note || null, id,
      );
      return get(id);
    })();
  }

  /** The sold items linked to a lodging, for the prerequisites of `shop` and `bath` (rule 11bis). */
  function soldCounts(propertyId) {
    const id = Number(propertyId);
    const options = db.prepare(`
      SELECT COUNT(*) AS n FROM guest_app_items i
      JOIN read_options o ON o.id = i.itemId AND o.archivedAt IS NULL
      JOIN read_property_options po ON po.optionId = o.id AND po.propertyId = ?
      WHERE i.kind = 'option' AND i.sold = 1
    `).get(id).n;
    const resources = db.prepare(`
      SELECT r.priceType FROM guest_app_items i
      JOIN read_resources r ON r.id = i.itemId
      WHERE i.kind = 'resource' AND i.sold = 1
        AND (EXISTS (SELECT 1 FROM read_resource_properties rp WHERE rp.resourceId = r.id AND rp.propertyId = ?)
          OR NOT EXISTS (SELECT 1 FROM read_resource_properties rp WHERE rp.resourceId = r.id))
    `).all(id).filter(isOffered);
    return {
      soldItems: options + resources.length,
      soldHourlyResources: resources.filter((r) => r.priceType === HOURLY).length,
    };
  }

  /**
   * Rule 1 — a new code for an enabled lodging: the old one answers like an unknown code from now on, and every
   * poster printed with it is dead. → the new code, or null for a lodging not in the app.
   */
  function regenerateCode(propertyId) {
    const code = generateLodgingCode();
    if (!valuesOf(propertyId).enabled) return null;
    const changed = db.prepare('UPDATE guest_app_lodgings SET lodgingCode = ? WHERE propertyId = ?').run(code, Number(propertyId)).changes;
    return changed ? code : null;
  }

  /** The code the poster prints — only for an enabled lodging; never over the JSON API. */
  function codeOf(propertyId) {
    if (!valuesOf(propertyId).enabled) return null;
    const row = db.prepare('SELECT lodgingCode FROM guest_app_lodgings WHERE propertyId = ?').get(Number(propertyId));
    return (row && row.lodgingCode) || null;
  }

  function mediaPath(mediaId) {
    const row = mediaId ? db.prepare('SELECT path FROM guest_media WHERE id = ?').get(Number(mediaId)) : null;
    return row ? row.path : null;
  }

  return {
    bedPlanOf, overflowOf, overflowValuesOf, checkTimes, codeOf, findEnabled, findEnabledByCode, get, listAll, listEnabled, mediaPath, regenerateCode, save, soldCounts,
  };
}

module.exports = createLodgingsModel;
module.exports.slugify = slugify;
