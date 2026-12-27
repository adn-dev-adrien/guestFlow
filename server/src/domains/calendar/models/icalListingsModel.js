// Grouped platform listings (specs/platforms/grouped-platform-listings.md): one platform listing that sells several properties.
// A listing owns its export token, its members and its calendars (`ical_sources` rows with `listingId`, filed under the lead property).

const crypto = require('crypto');
const db = require('../../../database');
const platformsModel = require('./platformsModel');
const stayCalendarReads = require('./stayCalendarReadsModel');
const { todayIso } = require('../../../shared/localDate');

const MAX_NAME_LENGTH = 80;
const LOCKED_MESSAGE = 'Des séjours à venir viennent de cette annonce : ses logements ne peuvent plus changer.';

const refusal = (status, code, error, field) => ({ status, code, error, ...(field ? { field } : {}) });

function createIcalListingsModel(database) {
  const platforms = platformsModel.create(database);

  const propertyRows = (ids) => {
    const found = database.prepare(`SELECT id, name, maxGuests, maxBabies FROM read_properties WHERE id IN (${ids.map(() => '?').join(',') || 'NULL'})`).all(...ids);
    return found;
  };

  function membersOf(listingId) {
    return database.prepare(`
      SELECT p.id, p.name, p.maxGuests, p.maxBabies
      FROM ical_listing_properties m JOIN read_properties p ON p.id = m.propertyId
      WHERE m.listingId = ? ORDER BY p.name COLLATE NOCASE, p.id
    `).all(listingId);
  }

  // Rule 5 — an ongoing or upcoming stay imported from one of the listing's calendars.
  function upcomingStays(listingId) {
    return database.prepare(`
      SELECT COUNT(*) AS n FROM read_reservations
      WHERE kind = 'reservation' AND endDate >= ? AND sourceIcalSourceId IN (SELECT id FROM ical_sources WHERE listingId = ?)
    `).get(todayIso(), listingId).n;
  }

  function view(row) {
    const properties = membersOf(row.id);
    return {
      id: row.id,
      name: row.name,
      leadPropertyId: row.leadPropertyId,
      properties,
      capacity: {
        guests: properties.reduce((sum, p) => sum + (Number(p.maxGuests) || 0), 0),
        babies: properties.reduce((sum, p) => sum + (Number(p.maxBabies) || 0), 0),
      },
      upcomingStays: upcomingStays(row.id),
      token: row.icalToken,
      // Rule 4 — the calendars the listing has; the platforms it may still add (never an own channel: it has no iCal feed).
      ...(() => {
        const lines = platforms.listForProperty(row.leadPropertyId, row.id);
        return {
          sources: lines.filter((line) => line.sourceId != null),
          addablePlatforms: lines.filter((line) => line.sourceId == null && !line.isDirectChannel).map((line) => ({ platformKey: line.platformKey, platformLabel: line.platformLabel })),
        };
      })(),
    };
  }

  // Rules 1, 6 — the listing's own fields, refused with the field named.
  function validate({ name, leadPropertyId, propertyIds }, ownId = null) {
    if (typeof name !== 'string') return refusal(400, 'LISTING_NAME_INVALID', `Le nom est requis (${MAX_NAME_LENGTH} caractères au plus).`, 'name');
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > MAX_NAME_LENGTH) return refusal(400, 'LISTING_NAME_INVALID', `Le nom est requis (${MAX_NAME_LENGTH} caractères au plus).`, 'name');
    const taken = database.prepare('SELECT id FROM ical_listings WHERE lower(name) = lower(?) AND id != ?').get(trimmed, ownId ?? -1);
    if (taken) return refusal(400, 'LISTING_NAME_TAKEN', 'Une annonce groupée porte déjà ce nom.', 'name');
    const given = Array.isArray(propertyIds) ? propertyIds : [];
    if (!given.every(Number.isInteger)) return refusal(400, 'LISTING_PROPERTY_UNKNOWN', 'Logement inconnu.', 'propertyIds');
    const ids = [...new Set(given)];
    if (ids.length < 2) return refusal(400, 'LISTING_TOO_FEW_PROPERTIES', 'Une annonce groupée réunit au moins deux logements.', 'propertyIds');
    if (!Number.isInteger(leadPropertyId)) return refusal(400, 'LISTING_LEAD_NOT_MEMBER', 'Le logement principal doit faire partie de l’annonce.', 'leadPropertyId');
    if (propertyRows(ids).length !== ids.length) return refusal(400, 'LISTING_PROPERTY_UNKNOWN', 'Logement inconnu.', 'propertyIds');
    if (!ids.includes(leadPropertyId)) return refusal(400, 'LISTING_LEAD_NOT_MEMBER', 'Le logement principal doit faire partie de l’annonce.', 'leadPropertyId');
    return { name: trimmed, leadPropertyId, propertyIds: ids };
  }

  const writeMembers = (listingId, ids) => {
    database.prepare('DELETE FROM ical_listing_properties WHERE listingId = ?').run(listingId);
    const insert = database.prepare('INSERT INTO ical_listing_properties (listingId, propertyId) VALUES (?, ?)');
    ids.forEach((id) => insert.run(listingId, id));
  };

  const newToken = () => crypto.randomBytes(32).toString('hex');

  const model = {
    list() {
      return database.prepare('SELECT * FROM ical_listings ORDER BY name COLLATE NOCASE, id').all().map(view);
    },

    get(id) {
      const row = database.prepare('SELECT * FROM ical_listings WHERE id = ?').get(Number(id));
      return row ? view(row) : null;
    },

    memberIds(listingId) {
      return database.prepare('SELECT propertyId FROM ical_listing_properties WHERE listingId = ? ORDER BY propertyId').all(Number(listingId)).map((r) => r.propertyId);
    },

    create(body) {
      const input = validate(body && typeof body === 'object' ? body : {});
      if (input.error) return input;
      let id;
      database.transaction(() => {
        id = Number(database.prepare('INSERT INTO ical_listings (name, leadPropertyId, icalToken) VALUES (?, ?, ?)').run(input.name, input.leadPropertyId, newToken()).lastInsertRowid);
        writeMembers(id, input.propertyIds);
      })();
      return { data: model.get(id), status: 201 };
    },

    update(id, rawBody) {
      const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
      const existing = database.prepare('SELECT * FROM ical_listings WHERE id = ?').get(Number(id));
      if (!existing) return refusal(404, 'LISTING_NOT_FOUND', 'Annonce groupée introuvable.');
      const input = validate({
        name: body.name ?? existing.name,
        leadPropertyId: body.leadPropertyId ?? existing.leadPropertyId,
        propertyIds: body.propertyIds ?? model.memberIds(existing.id),
      }, existing.id);
      if (input.error) return input;
      const before = model.memberIds(existing.id);
      const compositionChanged = Number(existing.leadPropertyId) !== input.leadPropertyId
        || before.length !== input.propertyIds.length || input.propertyIds.some((p) => !before.includes(p));
      if (compositionChanged && upcomingStays(existing.id) > 0) return refusal(409, 'LISTING_HAS_UPCOMING_STAYS', LOCKED_MESSAGE);
      database.transaction(() => {
        database.prepare("UPDATE ical_listings SET name = ?, leadPropertyId = ?, updatedAt = datetime('now') WHERE id = ?").run(input.name, input.leadPropertyId, existing.id);
        // The calendars are filed under the lead: they follow it.
        database.prepare('UPDATE ical_sources SET propertyId = ? WHERE listingId = ?').run(input.leadPropertyId, existing.id);
        writeMembers(existing.id, input.propertyIds);
      })();
      return { data: model.get(existing.id) };
    },

    remove(id) {
      const existing = database.prepare('SELECT id FROM ical_listings WHERE id = ?').get(Number(id));
      if (!existing) return refusal(404, 'LISTING_NOT_FOUND', 'Annonce groupée introuvable.');
      if (upcomingStays(existing.id) > 0) return refusal(409, 'LISTING_HAS_UPCOMING_STAYS', LOCKED_MESSAGE);
      database.prepare('DELETE FROM ical_listings WHERE id = ?').run(existing.id);
      return { status: 204 };
    },

    findByToken(token) {
      const row = database.prepare('SELECT id FROM ical_listings WHERE icalToken = ?').get(String(token));
      return row ? row.id : null;
    },

    regenerateToken(id) {
      const token = newToken();
      const changed = database.prepare("UPDATE ical_listings SET icalToken = ?, updatedAt = datetime('now') WHERE id = ?").run(token, Number(id)).changes;
      return changed ? token : null;
    },

    tokenOf(id) {
      const row = database.prepare('SELECT icalToken FROM ical_listings WHERE id = ?').get(Number(id));
      return row ? row.icalToken : null;
    },

    // The listings a property belongs to (the read-only line of its « Plateformes & iCal » tab, rule 3).
    forProperty(propertyId) {
      return database.prepare(`
        SELECT l.id, l.name FROM ical_listings l JOIN ical_listing_properties m ON m.listingId = l.id
        WHERE m.propertyId = ? ORDER BY l.name COLLATE NOCASE
      `).all(Number(propertyId));
    },

    // Rule 23 — the listing a fiche was imported from, null otherwise.
    ofReservation: (reservationId) => stayCalendarReads.listingOfReservation(database, reservationId),

    // The listing's calendar of a platform (matched by slug, as a property's calendar line is), or null.
    sourceOf(listingId, platformKey) {
      const slug = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const wanted = slug(platformKey);
      return database.prepare('SELECT id, propertyId, platformKey, platformLabel FROM ical_sources WHERE listingId = ? ORDER BY id DESC').all(Number(listingId))
        .find((src) => wanted && (slug(src.platformKey) === wanted || slug(src.platformLabel) === wanted)) || null;
    },

    LOCKED_MESSAGE,
  };
  return model;
}

const defaultModel = createIcalListingsModel(db);
defaultModel.buildModel = createIcalListingsModel;

module.exports = defaultModel;
