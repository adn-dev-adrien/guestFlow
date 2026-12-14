// Property iCal import model — iCal source CRUD + the anti-overbooking sync engine.
// syncSource is the canonical 5-step sync moved VERBATIM from routes/properties.js; never regress it
// (see the iCal anti-overbooking contract). Pure parsing lives in utils/icalParser.

const db = require('../../../database');
const { defaultMarksStaysClosed } = require('../utils/icalClosedFeed');
const { KNOWN_PLATFORM_COLORS, DEFAULT_PLATFORM_COLOR } = require('../constants/platformColors');
const { validateCalendarColor } = require('../../emails/utils/colorContrast');
const { isOptionalText, isFlag } = require('../../emails/utils/bodyText');
const {
  normalizePlatformKey,
  normalizeIcalSummary,
  extractSummaryFromIcalReservationNotes,
  parseGuestName,
  resolveIcalClientIdentity,
  parseIcsEvents,
  isWellFormedIcs,
  isCompleteIcs,
  buildEventHash,
  shouldSkipIcalReservationUpdate,
  isLockedDateDrift,
  buildIcalCreationHistoryChanges,
} = require('../utils/icalParser');
const icalDateDriftModel = require('./icalDateDriftModel');
const clientHistory = require('../../clients/utils/clientHistory');
const platformsModel = require('./platformsModel');
const { DEFAULT_PAYOUT_DUE_DAYS } = require('../../finance/utils/platformPayout');
const { addDaysToIsoDate } = require('../../devis/utils/devisHelpers');
const { formatPlatformName } = require('../utils/platformNameFormat');
const { getTodayIsoDate } = require('../../reservations/utils/reservationHelpers');
const { assignReservationNumberIfMissing } = require('../../reservations/utils/reservationNumber');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const icalCancellationModel = require('./icalCancellationModel');
const icalExportRangesModel = require('./icalExportRangesModel');
const { withdrawForStay } = require('../../reservations/utils/datesTaken');
const { classifyBookingEvent } = require('../utils/icalBookingEcho');
const { effectiveRange, timeColumnsOf } = require('../../reservations/utils/occupancy');
const { heldStays, EVER } = require('../../reservations/utils/stayHolds');
const notificationService = require('../../emails/utils/notificationService');
const { emit: emitPluginEvent } = require('../../../plugins/sdk/eventBus');
const { fetchPublic, readCapped, MAX_FEED_BYTES, FeedFetchError } = require('../utils/safeFeedFetch');
const { removeOrphanIcalPlaceholders, removeOrphanIcalImportClients } = require('./icalPlaceholderClientsMigration');
// Establishment closures (2026-06-06, narrowed 2026-10-27 — specs/platforms/lodgify-decommission.md §3 rule 17):
// the iCal sync inserts without `validateAvailability`, so it checks the closures itself. A new event
// entirely inside a closure is the closure's own echo and is skipped (counted in the sync result); a
// partial overlap or a known stay moved onto a closure is imported and flagged in conflict.
const establishmentClosuresModel = require('./establishmentClosuresModel');
const { hasLineId } = require('../../reservations/utils/lineRowTarget');
const { markReadsSaleLines } = require('../../catalogue/utils/saleLinesReaders');

// specs/platforms/ical-import-hardening.md rule 4 — a platform that accepts the connection and never answers
// used to hold the sync for Node's 5-minute default, and every source queued behind it.
const FETCH_TIMEOUT_MS = 20000;

const SOURCE_COLUMNS = `id, propertyId, name, url, platformKey, platformLabel, platformColor, isActive,
  collectsTouristTax, touristTaxRemittedByPlatform, disabled,
  lastSyncAt, lastSyncStatus, lastSyncMessage, lastImportedCount, createdAt, updatedAt`;

// specs/tourist-tax/per-platform-tourist-tax-three-way.md §3 rule 1 — derive the two stored booleans
// (collectsTouristTax + touristTaxRemittedByPlatform) from the single 3-way `touristTaxCollection`
// the client sends ('platform' | 'platform_reversed' | 'owner'). Falls back to the legacy
// `collectsTouristTax` boolean (+ optional remittedByPlatform) when the 3-way value is absent, then to
// the existing row, then to the default "platform handles everything". Normalises the invalid combo:
// collectsTouristTax = 0 ⇒ remittedByPlatform = 0 (if we collect at arrival, we always remit).
// Hosting-h2 rule 68 — a source's text is a string, null or absent; a tick reads as INVALID_PAYMENT_FLAG does.
const SOURCE_TEXTS = ['url', 'name', 'platformKey', 'platformLabel', 'platformColor', 'touristTaxCollection'];
const SOURCE_FLAGS = ['disabled', 'feedMarksStaysClosed', 'isActive', 'collectsTouristTax', 'touristTaxRemittedByPlatform'];

function resolveTouristTaxColumns(body = {}, existing = null) {
  let collects;
  let remitted;
  const mode = body.touristTaxCollection;
  if (mode === 'platform' || mode === 'platform_reversed' || mode === 'owner') {
    collects = mode === 'owner' ? 0 : 1;
    remitted = mode === 'platform' ? 1 : 0;
  } else if (body.collectsTouristTax !== undefined) {
    collects = body.collectsTouristTax === false || body.collectsTouristTax === 0 ? 0 : 1;
    remitted = body.touristTaxRemittedByPlatform === false || body.touristTaxRemittedByPlatform === 0 ? 0 : 1;
  } else if (existing) {
    collects = Number(existing.collectsTouristTax) === 0 ? 0 : 1;
    remitted = Number(existing.touristTaxRemittedByPlatform) === 0 ? 0 : 1;
  } else {
    collects = 1;
    remitted = 1;
  }
  if (collects === 0) remitted = 0;
  return { collectsTouristTax: collects, touristTaxRemittedByPlatform: remitted };
}

// Inverse of the above — the 3-way string consumers (UI Select, listForProperty payload) bind to.
function touristTaxCollectionString(collects, remitted) {
  if (Number(collects) === 0) return 'owner';
  return Number(remitted) === 0 ? 'platform_reversed' : 'platform';
}

function createPropertyIcalModel(database, { fetchTimeoutMs = FETCH_TIMEOUT_MS, fetchImpl } = {}) {
  // Bind the drift + cancellation models to the SAME database instance so prod and unit
  // tests share one consistent SQLite handle (the default exports are bound to the
  // production DB; tests build a fresh property-ical model on `:memory:`, and they need
  // matching companion models).
  const syncsInFlight = new Map();
  // specs/platforms/ical-sync-mapping-resilience.md rule 8 — per source: when the fetch behind the last observation
  // we consumed started, and when the last empty answer we counted finished.
  const lastObservedStart = new Map();
  const lastEmptyCompletedAt = new Map();
  const driftModel = icalDateDriftModel.buildModel(database);
  const cancellationModel = icalCancellationModel.buildModel(database);
  // 2026-06-06 — same DB-binding rationale for the closure model: tests build a fresh
  // property-ical model on :memory:, and the closure guard must consult THAT in-memory
  // closures table, not the prod one. Default export of establishmentClosuresModel is
  // bound to the prod DB; `.create(database)` returns a fresh instance bound to ours.
  const closuresModel = establishmentClosuresModel.create(database);

  // specs/platforms/ical-import-hardening.md rule 1 — a stay whose summary names nobody gets a placeholder client of
  // its own. One shared placeholder per feed (« Closed Not available » behind every Booking stay) meant
  // that writing a guest onto one fiche wrote it onto all of them.
  // Rule 17 of specs/resources/outside-booking-client-record.md — the placeholder client's creation leaves its line in the history, origin « Calendrier iCal ».
  const ICAL_SOURCE = { type: 'label', label: 'Calendrier iCal' };
  const insertIcalClient = (lastName, firstName) => {
    const id = Number(database.prepare("INSERT INTO clients (lastName, firstName, notes) VALUES (?, ?, '')").run(lastName, firstName).lastInsertRowid);
    clientHistory.record(database, id, null, database.prepare('SELECT * FROM clients WHERE id = ?').get(id), 'create', ICAL_SOURCE);
    return id;
  };
  function getOrCreateIcalClient(guestName, platformLabel) {
    const { firstName, lastName } = resolveIcalClientIdentity(guestName, platformLabel);
    if (guestName?.isFallback) {
      return insertIcalClient(lastName, firstName);
    }
    const existing = database.prepare(`
      SELECT id FROM clients
      WHERE lower(firstName) = lower(?) AND lower(lastName) = lower(?)
      ORDER BY id
      LIMIT 1
    `).get(firstName, lastName);
    if (existing) return Number(existing.id);

    return insertIcalClient(lastName, firstName);
  }

  function addReservationHistoryEntry(reservationId, eventType, changes) {
    database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
      .run(reservationId, eventType, JSON.stringify(changes || []));
  }

  function resolveSourceInput(body, existing = null) {
    const refused = SOURCE_TEXTS.find((key) => !isOptionalText(body[key]))
      || SOURCE_FLAGS.find((key) => body[key] !== undefined && !isFlag(body[key]));
    if (refused) return { error: 'Valeur invalide.', code: 'INVALID_FIELD', field: refused };
    const url = String(body.url ?? existing?.url ?? '').trim();
    const platformKeyInput = String(body.platformKey ?? existing?.platformKey ?? '').trim();
    const platformLabelInput = String(body.platformLabel ?? existing?.platformLabel ?? '').trim();
    const normalizedPlatformKey = normalizePlatformKey(platformKeyInput || platformLabelInput);
    // specs/platforms/normalize-platform-names.md §3.2 — `platformLabel` lands in `ical_sources.platformLabel`
    // and is propagated to `platforms.name` via the upsert hook below + `reservations.platform`
    // on every iCal-imported booking. Normalize to UpperCamelCase here so the entire chain sees
    // the canonical form (and the case-different duplicates that surfaced on the 2026-06-04
    // prod-copy DB don't reappear). Rule 22 — straight through `formatPlatformName`: a sentence-case
    // pass first erased the word boundaries (`GitesDeFrance` → `Gitesdefrance`), so saving a source
    // created a second catalogue row without the commission and tagged every import with it.
    const platformLabelRaw = platformLabelInput || platformKeyInput || normalizedPlatformKey;
    // 2026-10-27 spec review — the catalogue's spelling when one exists under the same slug (or the same
    // slug plus « .com »): `BookingCom` is Booking, `gites-de-france` is GitesDeFrance, never a second
    // platform. Built lazily and guarded: a minimal schema without `platforms` keeps the plain format.
    const catalogueLabel = (() => {
      try { return platformsModel.create(database).canonicalName(platformLabelRaw); } catch (_) { return null; }
    })();
    const platformLabel = catalogueLabel || formatPlatformName(platformLabelRaw) || platformLabelRaw;
    // A new source is keyed by its canonical platform; an existing one keeps its stored key (its imports
    // carry it) unless the body sends another.
    const platformKey = !existing && platformLabel ? normalizePlatformKey(platformLabel) : normalizedPlatformKey;

    // specs/platforms/platforms-and-ical-rework.md §3 rule 7 — the URL iCal is now OPTIONAL: empty ⇒ no sync
    // (the operator enters that platform's bookings manually). Only validate the format when present.
    if (url && !/^https?:\/\//i.test(url)) return { error: 'URL iCal invalide (http(s) requis).' };
    if (!normalizedPlatformKey) return { error: 'La plateforme est requise.' };

    const knownColor = KNOWN_PLATFORM_COLORS[platformKey] || KNOWN_PLATFORM_COLORS[normalizedPlatformKey];
    const chosenColor = String(body.platformColor || '').trim();
    // Rule 17 — the platform colour check of `PUT /api/platforms/:key/color`; the stored colour sent back passes.
    const colorRefusal = chosenColor && chosenColor !== String(existing?.platformColor ?? '').trim()
      ? validateCalendarColor(chosenColor) : null;
    if (colorRefusal) return { error: colorRefusal, code: 'INVALID_FIELD', field: 'platformColor' };
    const platformColor = knownColor || chosenColor || existing?.platformColor || DEFAULT_PLATFORM_COLOR;

    // §3 rule 10 — per (property, platform) "hidden from this property's reservation views" flag.
    const disabled = body.disabled === undefined
      ? (existing ? Number(existing.disabled) || 0 : 0)
      : (body.disabled === true || body.disabled === 1 ? 1 : 0);

    // specs/platforms/lodgify-decommission.md §3 rule 16 — the feed calls every stay « CLOSED - Not available ».
    // Kept on an edit that does not send it; a new source starts from the platform's spelling.
    const feedMarksStaysClosed = body.feedMarksStaysClosed === undefined
      ? (existing && existing.feedMarksStaysClosed !== undefined && existing.feedMarksStaysClosed !== null
        ? (Number(existing.feedMarksStaysClosed) === 1 ? 1 : 0)
        : (defaultMarksStaysClosed(platformKey, platformLabel) ? 1 : 0))
      : (body.feedMarksStaysClosed === true || body.feedMarksStaysClosed === 1 ? 1 : 0);

    return { url, normalizedPlatformKey: platformKey, platformLabel, name: platformLabel, platformColor, disabled, feedMarksStaysClosed };
  }

  // Rule 16 — written apart from the main INSERT/UPDATE so a minimal schema without the column keeps working.
  const hasClosedFlagColumn = (() => {
    try {
      return database.prepare('PRAGMA table_info(ical_sources)').all().some((c) => c.name === 'feedMarksStaysClosed');
    } catch { return false; }
  })();
  function writeClosedFlag(sourceId, value) {
    if (!hasClosedFlagColumn) return;
    database.prepare('UPDATE ical_sources SET feedMarksStaysClosed = ? WHERE id = ?').run(value, sourceId);
  }
  function sourceMarksStaysClosed(source) {
    if (hasClosedFlagColumn && source && source.id != null) {
      const row = database.prepare('SELECT feedMarksStaysClosed FROM ical_sources WHERE id = ?').get(source.id);
      if (row && row.feedMarksStaysClosed !== null) return Number(row.feedMarksStaysClosed) === 1;
    }
    return defaultMarksStaysClosed(source && source.platformKey, source && source.platformLabel, source && source.name);
  }

  const model = {
    listSources(propertyId) {
      const property = database.prepare('SELECT id FROM properties WHERE id = ?').get(propertyId);
      if (!property) return { error: 'Logement non trouvé', status: 404 };
      const data = database.prepare(`
        SELECT ${SOURCE_COLUMNS}
        FROM ical_sources
        WHERE propertyId = ?
        ORDER BY name COLLATE NOCASE, id DESC
      `).all(propertyId);
      return { data };
    },

    getSource(propertyId, sourceId) {
      return database.prepare('SELECT * FROM ical_sources WHERE id = ? AND propertyId = ?').get(sourceId, propertyId);
    },

    createSource(propertyId, body = {}) {
      const property = database.prepare('SELECT id FROM properties WHERE id = ?').get(propertyId);
      if (!property) return { error: 'Logement non trouvé', status: 404 };
      const input = resolveSourceInput(body);
      if (input.error) return { ...input, status: 400 };
      // Configure-on-demand (specs/platforms/platforms-and-ical-rework.md §3 rule 3): one row per
      // (property, platform). If this property already has a source for the platform, UPDATE it
      // instead of inserting a duplicate — so toggling tax then setting a URL both land on one row.
      // Matched by slug on the key or the label, like `listForProperty`: `gites-de-france` and
      // `gitesdefrance` are one platform (2026-10-27 spec review).
      const slugOf = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const wanted = new Set([slugOf(input.normalizedPlatformKey), slugOf(input.platformLabel)]);
      const existing = database.prepare('SELECT id, platformKey, platformLabel FROM ical_sources WHERE propertyId = ? ORDER BY id DESC')
        .all(propertyId)
        .find((src) => wanted.has(slugOf(src.platformKey)) || wanted.has(slugOf(src.platformLabel)));
      if (existing) return model.updateSource(propertyId, existing.id, { ...body, platformKey: existing.platformKey, platformLabel: input.platformLabel });
      // Tourist-tax handling: derive the two stored booleans from the 3-way `touristTaxCollection`
      // (or the legacy boolean). Defaults to "platform handles everything" (collects = 1, remitted = 1).
      const tax = resolveTouristTaxColumns(body);
      const result = database.prepare(`
        INSERT INTO ical_sources (
          propertyId, name, url, platformKey, platformLabel, platformColor, isActive, collectsTouristTax, touristTaxRemittedByPlatform, disabled, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(propertyId, input.name, input.url, input.normalizedPlatformKey, input.platformLabel, input.platformColor, body.isActive === false ? 0 : 1, tax.collectsTouristTax, tax.touristTaxRemittedByPlatform, input.disabled);
      // accounting-platform-commission-and-no-deposit.md §3.1 rule 2: surface this platform on
      // the dedicated config page right away (idempotent INSERT OR IGNORE).
      writeClosedFlag(result.lastInsertRowid, input.feedMarksStaysClosed);
      platformsModel.upsertByName(input.platformLabel);
      return { data: database.prepare('SELECT * FROM ical_sources WHERE id = ?').get(result.lastInsertRowid) };
    },

    updateSource(propertyId, sourceId, body = {}) {
      const existing = database.prepare('SELECT * FROM ical_sources WHERE id = ? AND propertyId = ?').get(sourceId, propertyId);
      if (!existing) return { error: 'Connexion iCal introuvable.', status: 404 };
      const input = resolveSourceInput(body, existing);
      if (input.error) return { ...input, status: 400 };
      if (database.prepare('SELECT 1 FROM ical_sources WHERE propertyId = ? AND platformKey = ? AND id != ?').get(propertyId, input.normalizedPlatformKey, sourceId)) {
        return { error: 'Plateforme déjà connectée sur ce logement.', code: 'SOURCE_EXISTS', field: 'platformKey', status: 409 };
      }
      const isActive = body.isActive === undefined ? existing.isActive : (body.isActive ? 1 : 0);
      // Tourist-tax handling: derive both booleans from the 3-way value (or legacy boolean), falling
      // back to the existing row when neither is supplied (preserve on URL-only / colour-only edits).
      const tax = resolveTouristTaxColumns(body, existing);
      database.prepare(`
        UPDATE ical_sources
        SET name = ?, url = ?, platformKey = ?, platformLabel = ?, platformColor = ?, isActive = ?,
            collectsTouristTax = ?, touristTaxRemittedByPlatform = ?, disabled = ?, updatedAt = datetime('now')
        WHERE id = ? AND propertyId = ?
      `).run(input.name, input.url, input.normalizedPlatformKey, input.platformLabel, input.platformColor, isActive, tax.collectsTouristTax, tax.touristTaxRemittedByPlatform, input.disabled, sourceId, propertyId);
      writeClosedFlag(sourceId, input.feedMarksStaysClosed);
      // ical-import-hardening rule 20 — an empty answer from the old URL must never confirm one from the new.
      if (String(existing.url || '').trim() && input.url !== existing.url) {
        database.prepare('UPDATE ical_sources SET emptyFeedStreak = 0 WHERE id = ?').run(sourceId);
        lastEmptyCompletedAt.delete(sourceId);
      }
      // §3.1 rule 2 — if the user renamed the platform, the previous row stays as a "ghost"
      // (see spec Q8); the new name lands on the page on next reload.
      platformsModel.upsertByName(input.platformLabel);
      return { data: database.prepare('SELECT * FROM ical_sources WHERE id = ?').get(sourceId) };
    },

    removeSource(propertyId, sourceId) {
      database.prepare('DELETE FROM ical_sources WHERE id = ? AND propertyId = ?').run(sourceId, propertyId);
      return { data: { ok: true } };
    },

    // The canonical anti-overbooking sync engine — moved verbatim. Do not change the algorithm.
    // specs/platforms/ical-import-hardening.md rules 4-5 — the feed's text, or an error the source line can show.
    // Bounded in time, and refused unless the document is complete: a cut-off feed would read every
    // event it lost as a cancellation.
    async fetchFeed(source) {
      let response;
      try {
        response = await fetchPublic(source.url, { signal: AbortSignal.timeout(fetchTimeoutMs), ...(fetchImpl ? { fetchImpl } : {}) });
      } catch (error) {
        if (error instanceof FeedFetchError) throw error;
        if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('Plateforme injoignable (délai dépassé).');
        }
        throw new Error('Plateforme injoignable.');
      }
      try {
        if (!response.ok) {
          throw new Error(`Impossible de lire le flux iCal (${response.status}).`);
        }
        let icsText;
        try {
          icsText = await readCapped(response, MAX_FEED_BYTES);
        } catch (error) {
          if (error instanceof FeedFetchError) throw error;
          throw new Error(error && error.name === 'TimeoutError' ? 'Plateforme injoignable (délai dépassé).' : 'Flux iCal interrompu.');
        }
        if (!isWellFormedIcs(icsText)) {
          throw new Error('Réponse iCal invalide (contenu non ICS).');
        }
        if (!isCompleteIcs(icsText)) {
          throw new Error('Flux iCal incomplet — synchronisation ignorée.');
        }
        return icsText;
      } finally {
        if (typeof response.release === 'function') await response.release();
      }
    },

    // A fetch stamped with its start and end times, so the sync can tell how an observation orders against
    // the other ones of the same source (rule 8).
    observeFeed(source) {
      const observation = { url: source.url, startedAt: performance.now(), completedAt: null };
      observation.promise = model.fetchFeed(source).finally(() => { observation.completedAt = performance.now(); });
      observation.promise.catch(() => {});
      return observation;
    },

    getOrCreateIcalClient,

    syncSource(source, { prefetched = null } = {}) {
      return (async () => {
        const property = database.prepare('SELECT id, defaultCheckIn, defaultCheckOut, defaultCautionAmount FROM properties WHERE id = ?').get(source.propertyId);
        if (!property) {
          throw new Error('Logement introuvable pour cette source iCal.');
        }

        const setEmptyFeedStreak = database.prepare('UPDATE ical_sources SET emptyFeedStreak = ? WHERE id = ?');
        let icsText;
        // A feed fetched ahead by syncMany (rule 4) arrives as an observation; otherwise fetch it now.
        const observation = prefetched || model.observeFeed(source);
        // Rule 8 — a feed fetched before the one we last consumed is older news, whether it answered or
        // failed: applying it would revert that sync (dates), read its fresh stays as cancelled, or reset
        // its empty-feed streak.
        const staleResult = () => ({
          scannedEvents: 0, createdCount: 0, createdReservationIds: [], updatedCount: 0, unchangedCount: 0,
          lockedCount: 0, removedCount: 0, skippedClosureCount: 0, takenOverCount: 0,
          conflictReservationIds: [], movedIntoConflictIds: [], skipped: 'newer sync applied',
        });
        const isStale = () => observation.startedAt < (lastObservedStart.get(source.id) ?? -Infinity);
        // ical-import-hardening rule 20 — the row is read again once the feed is back: a source stopped,
        // deleted or re-pointed while the pass was waiting must not receive what was fetched for the old state.
        const isSuperseded = () => {
          const row = database.prepare('SELECT isActive, url FROM ical_sources WHERE id = ?').get(source.id);
          return !row || Number(row.isActive) === 0 || row.url !== observation.url;
        };
        try {
          icsText = await observation.promise;
        } catch (fetchError) {
          if (isSuperseded()) return { ...staleResult(), skipped: 'source changed' };
          if (isStale()) return staleResult();
          // A fetch/parse failure is not an "empty feed" observation — reset the streak so two
          // empties separated by an outage never confirm each other (§3 rule 4).
          setEmptyFeedStreak.run(0, source.id);
          throw fetchError;
        }
        if (isSuperseded()) return { ...staleResult(), skipped: 'source changed' };
        if (isStale()) return staleResult();
        lastObservedStart.set(source.id, observation.startedAt);
        // specs/platforms/lodgify-decommission.md §3 rule 5 — Booking.com's feed calls every taken night
        // « CLOSED - Not available », real reservations included: keep them, the cover check flags the overlaps.
        // Rule 16 — which feed does so is the source's own setting, not the slug `booking`: under
        // `booking-com` every stay used to be dropped, then cancelled by the empty-feed sweep.
        const isBookingFeed = sourceMarksStaysClosed(source);
        const events = parseIcsEvents(icsText, { keepUnavailable: isBookingFeed });

        // Empty-feed guard (specs/platforms/ical-sync-mapping-resilience.md §3 rules 3-4). A feed that
        // suddenly parses to 0 events while this source still holds mappings would wipe the whole
        // UID→reservation memory in one sweep (2026-07-21 GdF incident: one degenerate 200 →
        // 11 duplicates on the next sync). Only trust the emptiness from the 2nd consecutive
        // empty fetch; a non-empty parse resets the streak. The streak is read from the DB (not
        // the in-memory source row: some callers load sources with a fixed column list).
        if (events.length === 0) {
          const prevStreak = Number(database.prepare('SELECT emptyFeedStreak FROM ical_sources WHERE id = ?').get(source.id)?.emptyFeedStreak || 0);
          // Rule 8 — an empty answer fetched before the previous empty one completed saw the same outage.
          const isNewObservation = observation.startedAt >= (lastEmptyCompletedAt.get(source.id) ?? -Infinity);
          const streak = isNewObservation ? prevStreak + 1 : Math.max(prevStreak, 1);
          lastEmptyCompletedAt.set(source.id, observation.completedAt);
          setEmptyFeedStreak.run(streak, source.id);
          const mappingCount = database.prepare('SELECT COUNT(*) c FROM ical_import_events WHERE sourceId = ?').get(source.id).c;
          if (mappingCount > 0 && streak < 2) {
            throw new Error('Flux vide inattendu — synchronisation ignorée en attente de confirmation.');
          }
        } else {
          setEmptyFeedStreak.run(0, source.id);
        }

        const getMapping = database.prepare('SELECT reservationId, eventHash FROM ical_import_events WHERE sourceId = ? AND eventUid = ?');
        const getFallbackMapping = database.prepare(`
          SELECT eventUid, reservationId, eventHash
          FROM ical_import_events
          WHERE sourceId = ? AND startDate = ? AND endDate = ? AND summaryNormalized = ?
          ORDER BY lastSeenAt DESC
          LIMIT 1
        `);
        // Cross-platform lookup: an existing reservation imported from ANOTHER source of the same
        // property, matching dates + normalized guest name (excludes the current source — that's the
        // per-source fallback above).
        const getCrossSourceMapping = database.prepare(`
          SELECT iie.eventUid, iie.reservationId, iie.eventHash
          FROM ical_import_events iie
          JOIN ical_sources s ON s.id = iie.sourceId
          WHERE s.propertyId = ? AND iie.sourceId != ? AND iie.startDate = ? AND iie.endDate = ? AND iie.summaryNormalized = ?
          ORDER BY iie.lastSeenAt DESC
          LIMIT 1
        `);
        // specs/platforms/ical-summary-fallback-cross-uid.md — step 3.5 in the matching cascade.
        // When the platform re-issues a NEW UID alongside a date change (Abracadaroom
        // does this on every reschedule), every prior fallback fails (they all key on
        // the NEW dates) but the SUMMARY stays stable. We return every candidate so the
        // caller can (a) discard active mappings (= UIDs still in the current feed:
        // those would be a false-positive remap of two unrelated bookings sharing a
        // generic summary like "Closed Period") and (b) enforce a uniqueness gate over
        // the remaining truly-stale candidates.
        const listSameSourceMappingsBySummary = database.prepare(`
          SELECT eventUid, reservationId, eventHash, startDate
            FROM ical_import_events
           WHERE sourceId = ? AND summaryNormalized = ?
           ORDER BY datetime(lastSeenAt) DESC
        `);
        const listMappings = database.prepare('SELECT eventUid, reservationId FROM ical_import_events WHERE sourceId = ?');
        const getMappingWithDates = database.prepare('SELECT eventUid, reservationId, eventHash, startDate FROM ical_import_events WHERE sourceId = ? AND eventUid = ?');
        const deleteMapping = database.prepare('DELETE FROM ical_import_events WHERE sourceId = ? AND eventUid = ?');
        const upsertMapping = database.prepare(`
          INSERT INTO ical_import_events (sourceId, eventUid, reservationId, eventHash, startDate, endDate, summaryNormalized, lastSeenAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(sourceId, eventUid)
          DO UPDATE SET
            reservationId=excluded.reservationId,
            eventHash=excluded.eventHash,
            startDate=excluded.startDate,
            endDate=excluded.endDate,
            summaryNormalized=excluded.summaryNormalized,
            lastSeenAt=datetime('now')
        `);
        // startDate/endDate are needed so the locked date-drift detector
        // (isLockedDateDrift / icalDateDriftModel) can compare the persisted dates against the
        // ones proposed by the source feed — see specs/platforms/ical-sync-override-locked-dates.md §3.
        // A minimal test schema without `kind` has no stay set aside (specs/planning/calendar-property-parity.md rule 22).
        const hasKind = database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'kind');
        const getReservationById = database.prepare(`SELECT id, ${hasKind ? 'kind' : "'reservation' AS kind"}, sourceType, icalSyncLocked, startDate, endDate FROM reservations WHERE id = ?`);
        // Step ①bis (specs/platforms/ical-sync-mapping-resilience.md §3 rule 1) — the reservation row itself
        // stores the feed UID. If the mapping table lost its memory (2026-07-21 incident: one
        // degenerate empty fetch swept every mapping), this lookup re-claims the reservation
        // directly and the mapping is rebuilt, instead of falling through to the summary
        // heuristics (useless for pre-`icalOriginalSummary` rows) and inserting a duplicate.
        const getReservationBySourceUid = database.prepare(`
          SELECT id FROM reservations
          WHERE sourceType = 'ical' AND sourceIcalSourceId = ? AND sourceIcalEventUid = ?
          ORDER BY id DESC
          LIMIT 1
        `);
        // Rule 5 — self-healing backfill: any matched reservation with an empty
        // icalOriginalSummary (imported before the column existed) gets it filled from the feed,
        // so the legacy content fallback works for it on the next incident.
        const backfillOriginalSummary = database.prepare(`
          UPDATE reservations SET icalOriginalSummary = ?
          WHERE id = ? AND ifnull(icalOriginalSummary, '') = ''
        `);
        const listSourceReservationsByDates = database.prepare(`
          SELECT id, sourceType, icalSyncLocked, sourceIcalEventUid, notes, icalOriginalSummary
          FROM reservations
          WHERE sourceType = 'ical'
            AND sourceIcalSourceId = ?
            AND startDate = ?
            AND endDate = ?
          ORDER BY id DESC
        `);
        const markReservationUid = database.prepare(`
          UPDATE reservations
          SET sourceIcalEventUid = ?, updatedAt = datetime('now')
          WHERE id = ? AND ifnull(sourceIcalEventUid, '') != ?
        `);
        const insertReservation = database.prepare(`
          INSERT INTO reservations (
            propertyId, clientId, startDate, endDate, adults, children, teens, babies,
            singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime,
            platform, totalPrice, discountPercent, finalPrice,
            depositAmount, depositDueDate, depositPaid,
            balanceAmount, balanceDueDate, balancePaid,
            sourceType, sourcePlatformKey, sourceIcalSourceId, sourceIcalEventUid, icalSyncLocked,
            notes, cautionAmount, icalOriginalSummary
          ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, NULL, NULL, NULL, ?, ?, ?, 0, 0, 0, 0, NULL, 0, 0, ?, 0, 'ical', ?, ?, ?, 0, ?, ?, ?)
        `);
        // specs/platforms/platform-payout-due-date.md §3.1 rule 9 — the platform's payout deadline, known the
        // moment the booking lands: `endDate + payoutDueDays`. Written even though the imported row
        // carries `balanceAmount = 0` (the amount arrives later, when the operator enters the
        // platform's figures) — the deadline is a fact about the booking, not about the amount.
        // Resolved from the SOURCE's platform label, which is what the catalogue row is named after.
        // Bound to the INJECTED database, like the drift/cancellation/closure models above — a unit
        // test syncing against `:memory:` must read that DB's platforms, not the production one.
        // Built lazily inside the guard: `createPlatformsModel` prepares its statements eagerly, so a
        // minimal schema with no `platforms` table throws here and falls back to the default delay.
        const payoutDueDays = (() => {
          try {
            return platformsModel.create(database)
              .getPayoutDueDays(source.platformLabel || source.name || source.platformKey);
          } catch (_) { return DEFAULT_PAYOUT_DUE_DAYS; }
        })();
        const payoutDueDateFor = (endDate) => addDaysToIsoDate(endDate, payoutDueDays);
        // specs/platforms/normalize-platform-names.md §3.2 rule 8bis — the value that lands in
        // `reservations.platform` is the CANONICAL platform name, never the slug. Writing
        // `source.platformKey` here (as this sync used to) stored `abracadaroom` /
        // `gites-de-france` next to the `Abracadaroom` / `GitesDeFrance` of manually-created
        // reservations, so the same platform showed up twice — a fresh drift re-created at every
        // sync between two boots, which is what the operator saw in the calendar legend.
        // `sourcePlatformKey` keeps the slug: it identifies the FEED, not the platform label.
        const platformName = formatPlatformName(source.platformLabel || source.name || source.platformKey)
          || source.platformKey;
        // Apply the property's default options to a freshly-created iCal reservation so a bed-linen
        // (or any) default option appears immediately on the booking, marked `offered` per the
        // property setting (specs/linen/bed-config-in-linen-card.md §10 follow-up). Paid defaults are PRICED
        // through the authoritative engine at import (specs/options/import-price-default-options.md) so an
        // « obligatoire par défaut mais payante » option shows its real amount immediately instead of 0;
        // free (offered=1) defaults stay 0. The reservation ROW itself stays unpriced — an iCal booking
        // carries no stay price (the platform handles payment); only the option LINES get amounts.
        // Guarded: minimal test schemas may lack the pricing / option tables → no-op / legacy zero insert.
        let applyPropertyOptionDefaults = () => {};
        // Re-price a NON-locked (never-edited) iCal reservation's existing option lines when a re-sync
        // changes the stay (e.g. a per_night option must follow the new number of nights). Only pristine
        // reservations reach the update path — a manual edit locks the reservation and diverts re-syncs to
        // the date-drift flow (shouldSkipIcalReservationUpdate) — so there is no operator work to clobber.
        let repriceReservationDefaultOptions = () => {};
        try {
          // Internal LINEN options (specs/linen/laundry-bath-mat.md §3 rule 11, e.g. the bath-mat option)
          // are NOT materialised onto the booking — they're counted via the laundry/stock
          // property-default fallback and never shown client-side. Scoped to linen: a non-linen
          // internal option still materialises (so it keeps its planning card). Guarded so a schema
          // without the columns degrades to "materialise everything" (prior behaviour).
          const optCols = database.prepare('PRAGMA table_info(options)').all().map((c) => c.name);
          const hasDisplayToClient = optCols.includes('displayToClient');
          const linenCols = ['countsAsBedLinen', 'countsAsBathroomLinen', 'countsAsBathMat'].filter((c) => optCols.includes(c));
          const skipScopeSelect = hasDisplayToClient
            ? `, o.displayToClient${linenCols.length ? `, ${linenCols.map((c) => `o.${c}`).join(', ')}` : ''}`
            : '';
          // The bathrobe follows the party (specs/linen/bathrobe-stay-option.md rule 5): a default never goes in as a typed 1.
          const hasBathrobe = optCols.includes('countsAsBathrobe');
          const hasFollowsColumn = database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'countFollowsParty');
          const listPropertyOptionDefaults = database.prepare(`
            SELECT d.optionId, d.offered, o.priceType${skipScopeSelect}${hasBathrobe ? ', o.countsAsBathrobe' : ''}
            FROM property_option_defaults d
            JOIN options o ON o.id = d.optionId
            WHERE d.propertyId = ?
          `);
          const insertReservationOption = database.prepare(`
            INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered${hasFollowsColumn ? ', countFollowsParty' : ''})
            VALUES (?, ?, ?, ?, ?, ?, ?, ?${hasFollowsColumn ? ', ?' : ''})
          `);
          // Rule 85: each stored line is repriced on its own row, never the article's rows together.
          const optionRowsHaveLineId = hasLineId(database, 'reservation_options');
          // `quantity` and the bathrobe flag ride along: a stored bathrobe row that does not follow the party is re-priced at its own count, never at a typed 1.
          const listReservationOptionRows = database.prepare(`SELECT ${optionRowsHaveLineId ? 'ro.lineId, ' : ''}ro.optionId, ro.offered, ro.quantity${hasFollowsColumn ? ', ro.countFollowsParty' : ''}${hasBathrobe ? ', o.countsAsBathrobe' : ''}
            FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ?`);
          const updateReservationOptionAmount = database.prepare(`
            UPDATE reservation_options SET quantity = ?, unitPrice = ?, billedUnits = ?, totalPrice = ?
            WHERE ${optionRowsHaveLineId ? 'lineId = ?' : 'reservationId = ? AND optionId = ?'}
          `);
          const isInternalLinen = (d) => hasDisplayToClient
            && Number(d.displayToClient) === 0
            && linenCols.some((c) => Number(d[c]) === 1);
          // Price a set of option rows ({ optionId, offered }) through the authoritative engine for the
          // given stay → Map(optionId → priced line). offered=1 rows keep totalPrice 0 (the engine zeroes
          // them, exactly like a save). Guarded → empty map on any pricing failure so the caller can fall
          // back. Shared by the create (insert) and re-sync (update) paths so pricing stays single-sourced.
          const priceOptionLinesById = (propertyId, stay, optionRows) => {
            const byId = new Map();
            if (!optionRows.length) return byId;
            try {
              const quote = calculateReservationQuote({
                db: database,
                propertyId,
                startDate: stay.startDate,
                endDate: stay.endDate,
                checkInTime: stay.checkInTime,
                checkOutTime: stay.checkOutTime,
                adults: stay.adults,
                children: 0,
                teens: 0,
                babies: 0,
                selectedOptions: optionRows.map((r) => {
                  const bathrobe = hasBathrobe && Number(r.countsAsBathrobe) === 1;
                  // A bathrobe row stored as typed keeps its count; one that follows (or a default not stored yet) follows.
                  if (bathrobe && r.quantity != null && hasFollowsColumn && Number(r.countFollowsParty) !== 1) return { optionId: r.optionId, quantity: Number(r.quantity) };
                  return { optionId: r.optionId, quantity: 1, ...(Number(r.countFollowsParty) === 1 || bathrobe ? { countFollowsParty: 1 } : {}) };
                }),
                offeredOptionIds: optionRows.filter((r) => r.offered).map((r) => r.optionId),
              });
              for (const line of (quote.optionLines || [])) byId.set(Number(line.optionId), line);
            } catch { /* pricing unavailable → empty map → legacy zero amounts */ }
            return byId;
          };
          applyPropertyOptionDefaults = (reservationId, propertyId, stay) => {
            const defaults = listPropertyOptionDefaults.all(propertyId).filter((d) => !isInternalLinen(d));
            if (defaults.length === 0) return;
            const pricedById = priceOptionLinesById(propertyId, stay, defaults);
            for (const d of defaults) {
              const line = pricedById.get(Number(d.optionId));
              insertReservationOption.run(
                reservationId,
                d.optionId,
                line ? (line.quantity || 1) : 1,
                line ? Number(line.unitPrice || 0) : 0,
                line ? Number(line.billedUnits || 0) : 0,
                d.priceType || 'per_stay',
                line ? Number(line.totalPrice || 0) : 0,
                d.offered ? 1 : 0,
                ...(hasFollowsColumn ? [line && line.countFollowsParty != null ? Number(line.countFollowsParty) : 0] : []),
              );
            }
          };
          repriceReservationDefaultOptions = (reservationId, propertyId, stay) => {
            const rows = listReservationOptionRows.all(reservationId);
            if (rows.length === 0) return;
            const pricedById = priceOptionLinesById(propertyId, stay, rows.filter((r, i) => rows.findIndex((o) => o.optionId === r.optionId) === i));
            for (const r of rows) {
              const line = pricedById.get(Number(r.optionId));
              if (!line) continue; // no priced line (engine unavailable / option unlinked) → leave the row as-is
              updateReservationOptionAmount.run(
                line.quantity || 1,
                Number(line.unitPrice || 0),
                Number(line.billedUnits || 0),
                Number(line.totalPrice || 0),
                ...(r.lineId != null ? [r.lineId] : [reservationId, r.optionId]),
              );
            }
          };
        } catch { /* minimal test schema without these tables — skip defaults / reprice */ }
        const updateReservation = database.prepare(`
          UPDATE reservations
          SET startDate = ?, endDate = ?, adults = ?, checkInTime = ?, checkOutTime = ?, platform = ?, sourceIcalEventUid = ?,
              balanceDueDate = ?, updatedAt = datetime('now')
          WHERE id = ?
        `);

        // specs/platforms/lodgify-decommission.md §3 rules 1-4 — a channel's native feed takes over the stays
        // that another source (the Lodgify relay) imported for it. Guarded: a minimal test schema
        // without `kind` or `ical_superseded_events` simply has no takeover step.
        let takeover = null;
        try {
          takeover = {
            findCandidates: database.prepare(`
              SELECT id, sourceIcalSourceId FROM reservations
              WHERE propertyId = ? AND sourceType = 'ical' AND kind = 'reservation'
                AND startDate = ? AND endDate = ?
                AND ifnull(sourceIcalSourceId, -1) != ?
                AND lower(trim(platform)) = lower(trim(?))
            `),
            moveSource: database.prepare(`
              UPDATE reservations
              SET sourceIcalSourceId = ?, sourcePlatformKey = ?, sourceIcalEventUid = ?, updatedAt = datetime('now')
              WHERE id = ?
            `),
            listOtherMappings: database.prepare('SELECT sourceId, eventUid FROM ical_import_events WHERE reservationId = ? AND sourceId != ?'),
            supersede: database.prepare(`
              INSERT OR REPLACE INTO ical_superseded_events (sourceId, eventUid, reservationId, supersededBySourceId)
              VALUES (?, ?, ?, ?)
            `),
            isSuperseded: database.prepare('SELECT 1 FROM ical_superseded_events WHERE sourceId = ? AND eventUid = ?'),
            sourceLabel: database.prepare('SELECT platformLabel, name FROM ical_sources WHERE id = ?'),
          };
        } catch { takeover = null; }

        // specs/platforms/lodgify-decommission.md §3 rules 6-8 — what GuestFlow already holds on this property,
        // against which a Booking event is judged a conflict: stays from any other origin, closures, and
        // the ranges that left the export less than 72 h ago.
        let bookingCover = null;
        if (isBookingFeed) {
          const exportRanges = icalExportRangesModel.create(database);
          exportRanges.refresh(source.propertyId);
          bookingCover = [
            // The nights each stay really takes (early check-in / late check-out), as the export publishes them.
            ...database.prepare(`
              SELECT ${['startDate', 'endDate', ...timeColumnsOf(database)].join(', ')} FROM reservations
              WHERE propertyId = ? AND kind = 'reservation' AND ifnull(sourceIcalSourceId, -1) != ?
            `).all(source.propertyId, source.id).map((r) => effectiveRange(r)),
            // specs/reservations/domain-privatization.md rules 9, 12 — what a stay of another property holds here is held like a stay of the property.
            ...heldStays({ propertyId: source.propertyId, ...EVER }).map((r) => effectiveRange(r)),
            ...closuresModel.list({ propertyId: source.propertyId }),
            // Rule 14 — its own cancelled stay's tombstone never hides that stay re-booked.
            ...exportRanges.listActiveTombstones(source.propertyId, undefined, { excludeSourceId: source.id }),
          ];
        }

        // specs/platforms/ical-import-hardening.md rule 3 — an overbooking that already happened on a platform is
        // flagged whatever the feed: the stays GuestFlow holds from any other origin, against which a
        // new or moved stay is checked. Outside Booking an overlap never skips the event (there is no
        // echo to recognise), it only stamps `bookingConflictAt`. Guarded: a minimal test schema without
        // `kind` or the conflict column simply has no check.
        let otherStays = null;
        let markConflict = null;
        let clearConflict = null;
        let isFlagged = null;
        try {
          const cols = database.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
          if (cols.includes('bookingConflictAt') && cols.includes('kind')) {
            otherStays = database.prepare(`
              SELECT ${['id', 'startDate', 'endDate', ...timeColumnsOf(database)].join(', ')} FROM reservations
              WHERE propertyId = ? AND kind = 'reservation' AND ifnull(sourceIcalSourceId, -1) != ?
            `).all(source.propertyId, source.id).map((r) => ({ id: r.id, ...effectiveRange(r) }));
            otherStays.push(...heldStays({ propertyId: source.propertyId, ...EVER }).map((r) => ({ id: r.id, ...effectiveRange(r) })));
            markConflict = database.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ?');
            clearConflict = database.prepare('UPDATE reservations SET bookingConflictAt = NULL WHERE id = ?');
            isFlagged = database.prepare("SELECT 1 FROM reservations WHERE id = ? AND ifnull(bookingConflictAt, '') != ''");
          }
        } catch { otherStays = null; }
        // specs/platforms/lodgify-decommission.md §3 rule 17 — a closure is a taken range too: a stay that lands on
        // one, new or moved, is flagged like an overlap with another stay.
        const propertyClosures = database.prepare(`
          SELECT startDate, endDate FROM establishment_closures WHERE propertyId IS NULL OR propertyId = ?
        `).all(source.propertyId);
        const overlapsOtherStay = (stay, ownId = null) => (Boolean(otherStays)
          && classifyBookingEvent(stay, otherStays.filter((r) => Number(r.id) !== Number(ownId))) !== 'free')
          || classifyBookingEvent(stay, propertyClosures) !== 'free';

        let createdCount = 0;
        let updatedCount = 0;
        let unchangedCount = 0;
        let lockedCount = 0;
        let removedCount = 0;
        let skippedClosureCount = 0;
        let takenOverCount = 0;
        const conflictReservationIds = [];
        // Rule 3 — stays already known that a date change moved onto taken nights (notified like a new one).
        const movedIntoConflictIds = [];
        // Rule 6 — events whose UID the feed repeats, shown on the source line.
        const repeatedUidCount = events.filter((event) => event.repeatedUid).length;
        // IDs of GENUINELY-new reservations created in THIS sync run — drives the per-reservation
        // email notification post-commit (specs/site/site-booking-notifications.md §3 rule 7). Not a
        // "created today" query, so a re-sync of already-known rows never re-notifies.
        const createdReservationIds = [];
        // specs/payments/payment-link-lifecycle.md rule 32 — stays known before this run whose dates the feed moved.
        const redatedReservationIds = [];
        // Rule 1-5 of the date-change auto-approval spec — locked stays whose new dates were applied by this run: the plugins,
        // the operator and the Google calendar hear of them after the sync commits.
        const autoAppliedDates = [];

        const syncTx = database.transaction((eventList) => {
          const seenUids = new Set(eventList.map((event) => event.uid));
          // Rule 12 — a repeated UID's former mapping belongs to the event that arrives on its date: the
          // other events under that UID must not re-claim it through the same-summary heuristic.
          const repeatedClaims = new Map();
          eventList.filter((event) => event.repeatedUid).forEach((event) => {
            const base = getMappingWithDates.get(source.id, event.baseUid);
            if (base && String(base.startDate) === event.startDate) repeatedClaims.set(event.baseUid, { ...base, claimedBy: event.uid });
          });

          // Auto-resolve any pending cancellation alerts whose UID is back in the feed —
          // the platform un-cancelled the booking, so the alert is moot
          // (specs/platforms/ical-cancellation-approval.md §3 rule 4).
          cancellationModel.resolveOnReappearance(
            eventList.map((event) => ({ sourceId: source.id, eventUid: event.uid })),
          );

          for (const event of eventList) {
            // A stay this source used to relay, now owned by the channel's native feed (rule 2):
            // never re-import it while this (retired) source is still active.
            if (takeover && takeover.isSuperseded.get(source.id, event.uid)) {
              unchangedCount += 1;
              continue;
            }

            const eventHash = buildEventHash(event);
            const summaryNormalized = normalizeIcalSummary(event.summary);
            // specs/platforms/ical-summary-fallback-cross-uid.md rule 7 — a summary that names nobody (« Reserved »,
            // « BOOKED ») is shared by every stay of the feed: it identifies none of them.
            const summaryNamesNobody = parseGuestName(event.summary, event.description).isFallback;
            let mapping = getMapping.get(source.id, event.uid);
            let previousUid = event.uid;

            // Rule 12 — the stay mapped under the bare UID before the feed repeated it stays with the event
            // arriving on the same date.
            if (!mapping && event.repeatedUid) {
              const claim = repeatedClaims.get(event.baseUid);
              if (claim && claim.claimedBy === event.uid) {
                mapping = { reservationId: Number(claim.reservationId), eventHash: claim.eventHash };
                previousUid = event.baseUid;
              }
            }

            // Step ①bis — direct UID match on the reservations table (mapping memory lost).
            if (!mapping) {
              const uidReservation = getReservationBySourceUid.get(source.id, event.uid);
              if (uidReservation) {
                mapping = { reservationId: Number(uidReservation.id), eventHash: null };
              }
            }

            if (!mapping && summaryNormalized) {
              const fallbackMapping = getFallbackMapping.get(source.id, event.startDate, event.endDate, summaryNormalized);
              if (fallbackMapping) {
                mapping = fallbackMapping;
                previousUid = String(fallbackMapping.eventUid || '');
              }
            }

            if (!mapping && summaryNormalized) {
              const legacyCandidate = listSourceReservationsByDates
                .all(source.id, event.startDate, event.endDate)
                // Prefer the authoritative stored original name; fall back to the legacy notes parse for
                // pre-column rows. Robust even if the user renamed the client on the reservation.
                .find((row) => normalizeIcalSummary(row.icalOriginalSummary || extractSummaryFromIcalReservationNotes(row.notes)) === summaryNormalized);
              if (legacyCandidate) {
                mapping = { reservationId: Number(legacyCandidate.id), eventHash: null };
                previousUid = String(legacyCandidate.sourceIcalEventUid || '');
              }
            }

            // Step 3.5 — re-claim a moved booking when the platform re-issued its UID
            // (specs/platforms/ical-summary-fallback-cross-uid.md §3 rules 1-3). Every prior fallback
            // keyed on the NEW dates; this one keys on the stable summary. Two guards make
            // the heuristic safe:
            //   (a) we only consider candidates whose UID is NOT in the current feed —
            //       those are about to become stale, i.e. they map to a booking that has
            //       genuinely disappeared. An active candidate sharing a generic summary
            //       with the new event (e.g. two distinct "Closed Period" entries in the
            //       same feed) would otherwise be silently rewired.
            //   (b) uniqueness: exactly ONE stale candidate. With multiple stale matches
            //       the heuristic cannot tell which one moved → we fall through to step 4
            //       + INSERT and let the cancellation alert flow surface the orphans for
            //       manual arbitration.
            // Not on a Booking feed: every Booking event shares the summary « CLOSED - Not available »,
            // so a cancelled stay A and a new stay B arriving in the same sync would hand A's fiche to B
            // (specs/platforms/lodgify-decommission.md §3 rule 4bis — the exact-dates re-claim covers Booking).
            // Rule 7 — nor on any nameless summary: the same hand-over happened on Airbnb's « Reserved »
            // and Gîtes de France's « BOOKED ». The moved stay then goes through the cancellation approval
            // and the new one is created, which loses nothing.
            if (!mapping && summaryNormalized && !isBookingFeed && !summaryNamesNobody) {
              const sameSummaryCandidates = listSameSourceMappingsBySummary.all(source.id, summaryNormalized);
              const staleCandidates = sameSummaryCandidates.filter((c) => !seenUids.has(c.eventUid) && !repeatedClaims.has(c.eventUid));
              if (staleCandidates.length === 1) {
                const candidate = staleCandidates[0];
                mapping = { reservationId: Number(candidate.reservationId), eventHash: candidate.eventHash };
                previousUid = String(candidate.eventUid || '');
              }
            }

            // Takeover (specs/platforms/lodgify-decommission.md §3 rules 1-3) — the same stay, same platform, same
            // exact dates, imported by another source: this feed becomes its owner. Runs before the
            // Booking echo filter, which would otherwise mistake it for an echo. The stay is left
            // untouched (a native feed carries less than the relay did: no name, no guest count).
            if (!mapping && takeover) {
              const candidates = takeover.findCandidates.all(source.propertyId, event.startDate, event.endDate, source.id, platformName);
              if (candidates.length === 1) {
                const claimedId = Number(candidates[0].id);
                const previous = takeover.sourceLabel.get(candidates[0].sourceIcalSourceId) || {};
                takeover.listOtherMappings.all(claimedId, source.id).forEach((old) => {
                  takeover.supersede.run(old.sourceId, old.eventUid, claimedId, source.id);
                  deleteMapping.run(old.sourceId, old.eventUid);
                });
                takeover.moveSource.run(source.id, source.platformKey, event.uid, claimedId);
                upsertMapping.run(source.id, event.uid, claimedId, eventHash, event.startDate, event.endDate, summaryNormalized);
                addReservationHistoryEntry(claimedId, 'update', [{
                  field: 'sourceIcalSourceId',
                  label: 'Origine',
                  from: `Import iCal (${previous.platformLabel || previous.name || 'Source inconnue'})`,
                  to: `Import iCal (${source.platformLabel || source.name || 'Source inconnue'})`,
                }]);
                takenOverCount += 1;
                continue;
              }
            }

            // Booking only — the feed has no guest name, so a stay whose UID Booking re-issued can only
            // be recognised by its exact dates among this source's stays that left the feed.
            if (!mapping && isBookingFeed) {
              const ownStale = listSourceReservationsByDates
                .all(source.id, event.startDate, event.endDate)
                .filter((row) => !seenUids.has(String(row.sourceIcalEventUid || '')));
              if (ownStale.length === 1) {
                mapping = { reservationId: Number(ownStale[0].id), eventHash: null };
                previousUid = String(ownStale[0].sourceIcalEventUid || '');
              }
            }

            // Cross-platform de-dup: the SAME booking can appear in several platforms' feeds (same dates +
            // same guest name, different source + UID). Map it to the existing reservation from the other
            // source instead of creating a duplicate. previousUid stays this event's uid so the other
            // source's mapping is NOT removed — both sources then reference the one reservation.
            // specs/platforms/ical-import-hardening.md rule 15 — only on a summary that names someone: two platforms'
            // « Reserved » on the same dates are two stays sold twice, created and flagged in conflict.
            if (!mapping && summaryNormalized && !summaryNamesNobody) {
              const crossSource = getCrossSourceMapping.get(source.propertyId, source.id, event.startDate, event.endDate, summaryNormalized);
              if (crossSource) {
                mapping = { reservationId: Number(crossSource.reservationId), eventHash: crossSource.eventHash };
              }
            }

            // iCal imports leave `notes` empty: the import metadata (source, UID, summary) is noise in
            // the operator-facing note field. The original summary is still kept in its own column
            // (`icalOriginalSummary`, used for cross-UID dedup) and the platform/sourceType identify the
            // booking as an import. The note is reserved for the operator's own free text.
            const notes = '';

            // Closure guard (specs/platforms/lodgify-decommission.md §3 rule 17). A NEW event whose every night is
            // inside an operator-declared closure is the closure coming back from the channel: skipped, no
            // mapping, no alert. A new event only partly inside, or a known stay moved onto a closure, is a
            // real booking: it follows the normal path and is flagged in conflict (a locked stay raises its
            // date-drift alert instead) — before, it was dropped or frozen without a word.
            if (!mapping && classifyBookingEvent(event, propertyClosures) === 'echo') {
              skippedClosureCount += 1;
              continue;
            }

            // Booking cover (rules 6, 8): a night already held — wholly or partly — is a stay Booking sold
            // on nights GuestFlow holds. It is created and flagged in conflict, never dropped: Booking's
            // feed carries its own reservations only (rule 14), so there is no echo to recognise.
            let bookingConflict = false;
            if (!mapping && bookingCover) {
              bookingConflict = classifyBookingEvent(event, bookingCover) !== 'free';
            } else if (!mapping) {
              bookingConflict = overlapsOtherStay(event);
            }

            if (!mapping) {
              // Resolve the iCal client only where it is actually persisted (insert branches);
              // updates never relink clientId, so resolving it elsewhere would orphan clients.
              const clientId = getOrCreateIcalClient(parseGuestName(event.summary, event.description), source.platformLabel || source.name);
              const result = insertReservation.run(
                source.propertyId,
                clientId,
                event.startDate,
                event.endDate,
                event.adults,
                property.defaultCheckIn || '15:00',
                property.defaultCheckOut || '10:00',
                platformName,
                payoutDueDateFor(event.endDate),
                source.platformKey,
                source.id,
                event.uid,
                notes,
                property.defaultCautionAmount || 0,
                event.summary,
              );
              const reservationId = Number(result.lastInsertRowid);
              markReadsSaleLines(database, reservationId);
              applyPropertyOptionDefaults(reservationId, source.propertyId, {
                startDate: event.startDate,
                endDate: event.endDate,
                checkInTime: property.defaultCheckIn || '15:00',
                checkOutTime: property.defaultCheckOut || '10:00',
                adults: event.adults,
              });
              assignReservationNumberIfMissing(database, reservationId);
              upsertMapping.run(source.id, event.uid, reservationId, eventHash, event.startDate, event.endDate, summaryNormalized);
              addReservationHistoryEntry(reservationId, 'create', buildIcalCreationHistoryChanges(source, event.uid));
              if (bookingConflict && markConflict) {
                markConflict.run(new Date().toISOString(), reservationId);
                conflictReservationIds.push(reservationId);
              }
              createdCount += 1;
              createdReservationIds.push(reservationId);
              continue;
            }

            const mappedReservation = getReservationById.get(mapping.reservationId);
            // specs/planning/calendar-property-parity.md rule 22 — a stay set aside as a duplicate is never
            // updated, re-imported nor resurrected: its UID is known and unchanged.
            if (mappedReservation && mappedReservation.kind === 'superseded') {
              upsertMapping.run(source.id, event.uid, mapping.reservationId, eventHash, event.startDate, event.endDate, summaryNormalized);
              unchangedCount += 1;
              continue;
            }
            if (!mappedReservation) {
              const clientId = getOrCreateIcalClient(parseGuestName(event.summary, event.description), source.platformLabel || source.name);
              const result = insertReservation.run(
                source.propertyId,
                clientId,
                event.startDate,
                event.endDate,
                event.adults,
                property.defaultCheckIn || '15:00',
                property.defaultCheckOut || '10:00',
                platformName,
                payoutDueDateFor(event.endDate),
                source.platformKey,
                source.id,
                event.uid,
                notes,
                property.defaultCautionAmount || 0,
                event.summary,
              );
              const reservationId = Number(result.lastInsertRowid);
              markReadsSaleLines(database, reservationId);
              applyPropertyOptionDefaults(reservationId, source.propertyId, {
                startDate: event.startDate,
                endDate: event.endDate,
                checkInTime: property.defaultCheckIn || '15:00',
                checkOutTime: property.defaultCheckOut || '10:00',
                adults: event.adults,
              });
              assignReservationNumberIfMissing(database, reservationId);
              upsertMapping.run(source.id, event.uid, reservationId, eventHash, event.startDate, event.endDate, summaryNormalized);
              if (previousUid && previousUid !== event.uid) {
                deleteMapping.run(source.id, previousUid);
              }
              addReservationHistoryEntry(reservationId, 'create', buildIcalCreationHistoryChanges(source, event.uid));
              createdCount += 1;
              createdReservationIds.push(reservationId);
              continue;
            }

            markReservationUid.run(event.uid, mapping.reservationId, event.uid);
            if (event.summary) {
              backfillOriginalSummary.run(event.summary, mapping.reservationId);
            }
            if (previousUid && previousUid !== event.uid) {
              deleteMapping.run(source.id, previousUid);
              // specs/platforms/lodgify-decommission.md §3 rule 15 — the stay is back under a new UID: the alert its
              // old UID raised must not be left to delete it.
              cancellationModel.resolveForReservation(mapping.reservationId, source.id);
            }

            if (mapping.eventHash === eventHash) {
              upsertMapping.run(source.id, event.uid, mapping.reservationId, eventHash, event.startDate, event.endDate, summaryNormalized);
              unchangedCount += 1;
              continue;
            }

            if (shouldSkipIcalReservationUpdate(mappedReservation)) {
              // Locked: the reservation is NOT touched. If the source proposed new dates we
              // record a pending drift so the user can approve / reject from the Dashboard
              // (specs/platforms/ical-sync-override-locked-dates.md §3 rules 1-3). Other locked diffs
              // (summary / adults only) are skipped silently as before.
              // specs/platforms/ical-date-change-auto-approval.md rule 1 — onto free nights the platform's change is applied
              // by itself; anything else waits for the operator, as before.
              const drifted = isLockedDateDrift(mappedReservation, event);
              const auto = drifted
                ? driftModel.applyIfFree({ reservationId: mapping.reservationId, newStart: event.startDate, newEnd: event.endDate })
                : { applied: false };
              if (auto.applied) {
                autoAppliedDates.push({ reservationId: Number(mapping.reservationId), previousStart: auto.previousStart, previousEnd: auto.previousEnd });
              } else if (drifted) {
                driftModel.recordPending({
                  reservationId: mapping.reservationId,
                  previousStartDate: mappedReservation.startDate,
                  previousEndDate: mappedReservation.endDate,
                  newStartDate: event.startDate,
                  newEndDate: event.endDate,
                });
              }
              upsertMapping.run(source.id, event.uid, mapping.reservationId, eventHash, event.startDate, event.endDate, summaryNormalized);
              if (auto.applied) updatedCount += 1; else lockedCount += 1;
              continue;
            }

            // Resync never touches `notes` — the operator may have written their own note on the
            // booking and a re-sync must not clobber it.
            updateReservation.run(
              event.startDate,
              event.endDate,
              event.adults,
              property.defaultCheckIn || '15:00',
              property.defaultCheckOut || '10:00',
              platformName,
              event.uid,
              // Rule 8 — the payout deadline is derived from the departure, so a drift moves it too.
              // Only pristine (never-edited) reservations reach this path; a locked one is diverted
              // to the drift-approval flow and keeps its dates, hence its deadline.
              payoutDueDateFor(event.endDate),
              mapping.reservationId,
            );
            // Keep the (pristine) reservation's option amounts in sync with the new stay — a per_night
            // default must follow the changed number of nights (specs/options/import-price-default-options.md §3).
            // Locked reservations never reach here, so no operator customisation is overwritten.
            repriceReservationDefaultOptions(mapping.reservationId, source.propertyId, {
              startDate: event.startDate,
              endDate: event.endDate,
              checkInTime: property.defaultCheckIn || '15:00',
              checkOutTime: property.defaultCheckOut || '10:00',
              adults: event.adults,
            });
            upsertMapping.run(source.id, event.uid, mapping.reservationId, eventHash, event.startDate, event.endDate, summaryNormalized);
            // Rule 3 — a date change that lands on nights another stay holds is flagged once.
            const datesMoved = String(mappedReservation.startDate) !== event.startDate || String(mappedReservation.endDate) !== event.endDate;
            if (datesMoved) redatedReservationIds.push(Number(mapping.reservationId));
            if (datesMoved && markConflict) {
              const overlaps = overlapsOtherStay(event, mapping.reservationId);
              const flagged = Boolean(isFlagged.get(mapping.reservationId));
              if (overlaps && !flagged) {
                markConflict.run(new Date().toISOString(), mapping.reservationId);
                conflictReservationIds.push(Number(mapping.reservationId));
                movedIntoConflictIds.push(Number(mapping.reservationId));
              } else if (!overlaps && flagged) {
                // Rule 13 — moved off every taken night: the conflict is over, so is its badge.
                clearConflict.run(mapping.reservationId);
              }
            }
            updatedCount += 1;
          }

          // Soft cancellation flow (specs/platforms/ical-cancellation-approval.md §3 rule 1):
          // when a reservation's UID is no longer in this feed, drop this source's mapping
          // but DO NOT delete the reservation. If no OTHER source still references it,
          // record a pending cancellation alert for the Dashboard so the user explicitly
          // approves the deletion (or rejects it). Cross-platform-shared bookings still
          // survive until every feed drops them — the alert only fires once the last
          // mapping is gone.
          const staleMappings = listMappings
            .all(source.id)
            .filter((row) => !seenUids.has(row.eventUid));
          const countMappingsForReservation = database.prepare('SELECT COUNT(*) c FROM ical_import_events WHERE reservationId = ?');
          const reservationForCancellation = database.prepare('SELECT * FROM reservations WHERE id = ?');
          const todayIso = getTodayIsoDate();
          staleMappings.forEach((row) => {
            deleteMapping.run(source.id, row.eventUid);
            if (countMappingsForReservation.get(row.reservationId).c === 0) {
              // No other source still claims this reservation. Soft-record a pending
              // cancellation alert if the reservation still exists (a manual delete
              // between syncs is idempotent — we just drop the trailing mapping).
              const reservation = reservationForCancellation.get(row.reservationId);
              if (reservation) {
                // A PAST stay (checkout strictly before today) that the platform pruned
                // from its feed is NOT a cancellation to validate — platforms routinely
                // drop bygone bookings. Drop the stale mapping (already done above) and
                // keep the reservation, but raise no Dashboard alert (rule 1, past-stay
                // carve-out). Only present/future stays falling out of the feed are real
                // cancellations the operator must approve.
                const isPastStay = reservation.endDate && String(reservation.endDate) < todayIso;
                // specs/platforms/ical-cancellation-approval.md rule 13 — a stay already cancelled in GuestFlow has
                // nothing left to approve, and approving would delete the row with its credit note.
                const alreadyCancelled = (reservation.kind || 'reservation') !== 'reservation';
                if (!isPastStay && !alreadyCancelled) {
                  cancellationModel.recordPending({
                    reservationId: row.reservationId,
                    sourceId: source.id,
                    eventUid: row.eventUid,
                  });
                  removedCount += 1;
                }
              }
            }
          });

          // specs/payments/payment-link-lifecycle.md rules 10, 32 — a platform stay holds its nights: the unpaid devis and
          // reservations it now covers lose their payment links, in this transaction; their deactivation follows
          // the commit.
          [...createdReservationIds, ...redatedReservationIds].forEach((id) => withdrawForStay(database, id));

          removeOrphanIcalImportClients(database);
          removeOrphanIcalPlaceholders(database);
        });

        syncTx(events);
        // Rule 14 — a takeover changed who owns these ranges: record it now, not at the next export,
        // so a stay cancelled before then leaves a tombstone under its new owner.
        if (takenOverCount > 0) icalExportRangesModel.create(database).refresh(source.propertyId);

        return {
          scannedEvents: events.length,
          createdCount,
          createdReservationIds,
          updatedCount,
          unchangedCount,
          lockedCount,
          removedCount,
          skippedClosureCount,
          takenOverCount,
          conflictReservationIds,
          movedIntoConflictIds,
          autoAppliedDates,
          repeatedUidCount,
          rawIcal: icsText,
          parsedEvents: events,
        };
      })();
    },

    // Sync + persist the source status row (DRYs the formerly triplicated UPDATE block:
    // the /sync route, /sync-all route, and scheduledTasks.performAutoSync all use this).
    // specs/platforms/ical-sync-mapping-resilience.md rule 7 — one run per source at a time: a caller arriving while
    // the source is syncing joins that run, so one degenerate answer is never counted as two observations.
    syncSourceAndRecord(source, options = {}) {
      const running = syncsInFlight.get(source.id);
      if (running) return running;
      const run = model.runSourceSync(source, options);
      syncsInFlight.set(source.id, run);
      const release = () => syncsInFlight.delete(source.id);
      run.then(release, release);
      return run;
    },

    async runSourceSync(source, { prefetched = null } = {}) {
      // specs/platforms/platforms-and-ical-rework.md §3 rule 7 / edge case — a platform with no URL iCal is
      // manual-entry only: never fetch, never touch its sync status. Central guard so every caller
      // (syncOne, syncAllForProperty, scheduledTasks.performAutoSync) skips it identically.
      if (!String(source.url || '').trim()) {
        return {
          createdCount: 0, updatedCount: 0, unchangedCount: 0, lockedCount: 0,
          removedCount: 0, skippedClosureCount: 0, takenOverCount: 0,
          conflictReservationIds: [], createdReservationIds: [], skipped: true,
        };
      }
      try {
        const result = await model.syncSource(source, { prefetched });
        if (result.skipped) return result;
        // specs/platforms/platforms-and-ical-rework.md §6 — persist the per-category counts (JSON) for the
        // visual "État" cell, alongside the legacy free-text message (kept as a hover fallback).
        const syncCounts = JSON.stringify({
          created: result.createdCount,
          updated: result.updatedCount,
          removed: result.removedCount,
          unchanged: result.unchangedCount,
          locked: result.lockedCount,
          skippedClosure: result.skippedClosureCount,
          takenOver: result.takenOverCount || 0,
          conflicts: (result.conflictReservationIds || []).length,
          repeatedUids: result.repeatedUidCount || 0,
        });
        database.prepare(`
          UPDATE ical_sources
          SET lastSyncAt = datetime('now'),
              lastSyncStatus = 'success',
              lastSyncMessage = ?,
              lastSyncCounts = ?,
              lastImportedCount = ?,
              updatedAt = datetime('now')
          WHERE id = ?
        `).run(
          // `removedCount` now counts soft-cancellation alerts raised on the Dashboard,
          // not deletions (specs/platforms/ical-cancellation-approval.md §3 rule 8).
          // `skippedClosureCount` (2026-06-06) — events dropped because they fell on a
          // declared establishment closure. Surfaced for operator visibility in
          // `ical_sources.lastSyncMessage`.
          // specs/platforms/lodgify-decommission.md §3 rule 13 — takeovers and conflicts only
          // appear when non-zero, like the closure count.
          `${result.createdCount} créé(s), ${result.updatedCount} mis à jour${result.takenOverCount > 0 ? `, ${result.takenOverCount} reprise(s)` : ''}, ${result.lockedCount} verrouillé(s), ${result.removedCount} annulation(s) à valider${result.skippedClosureCount > 0 ? `, ${result.skippedClosureCount} ignoré(s) (fermeture)` : ''}${(result.conflictReservationIds || []).length > 0 ? `, ${result.conflictReservationIds.length} en conflit` : ''}${result.repeatedUidCount > 0 ? `, ${result.repeatedUidCount} au même identifiant` : ''}, ${result.unchangedCount} inchangé(s)`,
          syncCounts,
          result.createdCount + result.updatedCount,
          source.id,
        );
        // Best-effort, post-commit, per-reservation notification for genuinely-new iCal imports
        // (specs/site/site-booking-notifications.md §3 rule 7). Fire-and-forget so a slow/unconfigured
        // SMTP never delays or breaks the sync; the service swallows its own errors.
        // A Booking stay created in conflict gets the conflict alert instead (specs/platforms/lodgify-decommission.md
        // §3 rule 8) — one notification per stay, the one that asks for action.
        const conflictIds = new Set(result.conflictReservationIds || []);
        for (const reservationId of result.createdReservationIds || []) {
          if (conflictIds.has(reservationId)) {
            Promise.resolve(notificationService.notifyBookingConflict(reservationId, { origin: 'ical' })).catch(() => {});
          } else {
            Promise.resolve(notificationService.notifyNewIcalReservation(reservationId)).catch(() => {});
          }
        }
        for (const applied of result.autoAppliedDates || []) {
          emitPluginEvent('reservation.updated', { reservationId: applied.reservationId });
          Promise.resolve(notificationService.notifyIcalDateChange(applied.reservationId, { previousStart: applied.previousStart, previousEnd: applied.previousEnd, auto: true })).catch(() => {});
        }
        for (const reservationId of result.movedIntoConflictIds || []) {
          Promise.resolve(notificationService.notifyBookingConflict(reservationId, { origin: 'ical' })).catch(() => {});
        }
        // Bookings changed → announced here so every caller (syncOne, syncAllForProperty,
        // scheduledTasks.performAutoSync) gives the plugins the same low-latency signal (Google
        // reconciles — specs/plugins/plugins-phase-1-sdk.md rule 9). Fire-and-forget.
        if (result.createdCount + result.updatedCount + result.removedCount + (result.takenOverCount || 0) > 0) {
          emitPluginEvent('ical.imported', {
            created: result.createdCount,
            updated: result.updatedCount,
            removed: result.removedCount,
          });
        }
        return result;
      } catch (error) {
        database.prepare(`
          UPDATE ical_sources
          SET lastSyncAt = datetime('now'),
              lastSyncStatus = 'error',
              lastSyncMessage = ?,
              updatedAt = datetime('now')
          WHERE id = ?
        `).run(String(error.message || 'Erreur de synchronisation iCal'), source.id);
        throw error;
      }
    },

    async syncOne(propertyId, sourceId) {
      const source = model.getSource(propertyId, sourceId);
      if (!source) return { error: 'Connexion iCal introuvable.', status: 404 };
      // No URL ⇒ manual-entry platform; the UI hides the sync control, but defend the endpoint too.
      if (!String(source.url || '').trim()) {
        return { error: 'Aucune URL iCal configurée pour cette plateforme.', status: 400 };
      }
      // specs/platforms/ical-import-hardening.md rule 2 — an inactive source is stopped: the hourly pass and
      // « Synchroniser tout » already skip it, and the row's button must not bring back the stays the
      // operator deleted after stopping it (2026-10-16, Lodgify).
      if (Number(source.isActive) === 0) {
        return { error: 'Calendrier arrêté.', status: 409 };
      }
      try {
        let data = await model.syncSourceAndRecord(source);
        // Rule 20 — a click that joined a run which skipped the source (changed, or stale) fetched nothing for itself.
        if (typeof data.skipped === 'string') {
          const fresh = model.getSource(propertyId, sourceId);
          if (!fresh || Number(fresh.isActive) === 0) return { error: 'Calendrier arrêté.', status: 409 };
          data = await model.syncSourceAndRecord(fresh);
        }
        return { data };
      } catch (error) {
        return { error: String(error.message || 'Erreur de synchronisation iCal'), status: 400 };
      }
    },

    // specs/platforms/ical-import-hardening.md rule 4 — every feed is fetched at once, then applied one after the
    // other in id order, as before: a slow platform costs one timeout, not one per source behind it,
    // and the takeover / cross-source matching keeps seeing the sources in the same order.
    async syncMany(sources) {
      const feeds = new Map(sources.filter((s) => String(s.url || '').trim()).map((s) => {
        return [s.id, model.observeFeed(s)];
      }));
      const results = [];
      for (const source of sources) {
        try {
          const result = await model.syncSourceAndRecord(source, { prefetched: feeds.get(source.id) || null });
          results.push({ sourceId: source.id, sourceName: source.name, ok: true, ...result });
        } catch (error) {
          results.push({ sourceId: source.id, sourceName: source.name, ok: false, error: String(error.message || 'Erreur de synchronisation iCal') });
        }
      }
      return results;
    },

    async syncAllForProperty(propertyId) {
      // Skip empty-URL sources (manual-entry platforms) — no fetch, no error rows (§3 edge case).
      const sources = database.prepare(
        "SELECT * FROM ical_sources WHERE propertyId = ? AND isActive = 1 AND trim(COALESCE(url, '')) != '' ORDER BY id"
      ).all(propertyId);
      if (!sources.length) return { ok: true, results: [] };
      return { ok: true, results: await model.syncMany(sources) };
    },
  };

  return model;
}

const defaultModel = createPropertyIcalModel(db);
defaultModel.buildModel = createPropertyIcalModel;

module.exports = defaultModel;
