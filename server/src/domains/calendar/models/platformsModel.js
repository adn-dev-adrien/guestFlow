/**
 * Platforms model — CRUD on the deduped per-platform commission config.
 *
 * The `platforms` table holds ONE row per unique platform name across the whole app — seeded
 * once at boot from `DISTINCT ical_sources.platformLabel` and topped up on every iCal source
 * create/update through `upsertByName`. The Direct row (id 1, name 'direct') is always
 * present and never editable.
 *
 * Spec: specs/accounting/accounting-platform-commission-and-no-deposit.md §3.1.
 *
 * Factory `create(db)` (+ a default bound to the production DB), mirroring the other models.
 */

const db = require('../../../database');
const { touristTaxModeOf } = require('../../catalogue/utils/platformTaxMode');
const { COMMISSION_REGIMES, commissionRegimeOf } = require('../../finance/utils/commissionRegime');
const {
  formatPlatformName, isDirectChannel, refreshDirectChannels, refreshChoreFreeChannels, refreshBabyBedFreeChannels, refreshGuestContactChannels,
} = require('../../catalogue/utils/platformNameFormat');
const { KNOWN_PLATFORM_COLORS, DEFAULT_PLATFORM_COLOR } = require('../../../shared/platformColors');
const { DEFAULT_PAYOUT_DUE_DAYS, normalizePayoutDueDays } = require('../../../shared/platformPayout');
const { PLATFORM_LIMITS, parseBoundedNumber } = require('../../settings/utils/inputLimits');
const { describeIcalSync } = require('../utils/icalSyncStatus');
const { defaultMarksStaysClosed } = require('../utils/icalClosedFeed');

const DIRECT_NAME = 'direct';

// Airbnb forbids checkout chores (airbnb-no-checkout-chores.md), both hand out a relay e-mail address instead of the guest's own, and
// Booking.com does not let the host charge for a baby bed (baby-bed-supplement.md rule 20).
const PLATFORM_STARTING_RULES = Object.freeze({
  airbnb: Object.freeze({ forbidsGuestChores: true, relaysGuestEmail: true, babyBedFree: false }),
  booking: Object.freeze({ forbidsGuestChores: false, relaysGuestEmail: true, babyBedFree: true }),
});

// Reduce any platform name/key shape to its slug (lowercase, alphanumeric only) — the key used by
// KNOWN_PLATFORM_COLORS and by the client colour map. Mirrors client constants/platforms.js.
function platformSlug(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

// Parse the persisted JSON sync-counts blob into a plain object (null when absent / unparsable, e.g.
// rows synced before the column existed). Shape: { created, updated, removed, unchanged, locked, skippedClosure }.
function parseSyncCounts(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

// Resolve a platform's display colour from its (optional) custom override → built-in brand colour →
// the grey default. `customColor` is `platforms.color` (NULL/'' when unset).
function resolveColor(name, customColor) {
  const custom = String(customColor || '').trim();
  if (custom) return custom;
  return KNOWN_PLATFORM_COLORS[platformSlug(name)] || DEFAULT_PLATFORM_COLOR;
}

// specs/tourist-tax/per-platform-tourist-tax-three-way.md — the GLOBAL 3-way tourist-tax mode ⇄ the two stored
// booleans. 'platform' = collects + remits to commune (1,1); 'platform_reversed' = collects, reverses
// to us (1,0); 'owner' = we collect at arrival (0,0). Invalid combo (collects=0 + remitted=1) is
// normalised away (we-collect always means we remit).
function touristTaxCollectionToFlags(mode) {
  if (mode === 'owner') return { collectsTouristTax: 0, touristTaxRemittedByPlatform: 0 };
  if (mode === 'platform_reversed') return { collectsTouristTax: 1, touristTaxRemittedByPlatform: 0 };
  return { collectsTouristTax: 1, touristTaxRemittedByPlatform: 1 }; // 'platform' (default)
}
function flagsToTouristTaxCollection(collects, remitted) {
  if (Number(collects) === 0) return 'owner';
  return Number(remitted) === 0 ? 'platform_reversed' : 'platform';
}

// Colour-only slugs: kept in KNOWN_PLATFORM_COLORS so legacy data still resolves to the brand colour,
// but NOT offered as their own dropdown entry — they fold into another platform's canonical name.
// `gitedefrance` (legacy singular "Gîte de France") folds into the plural "Gîtes de France".
const COLOR_ONLY_SLUGS = new Set(['gitedefrance']);
// Curated display names where the slug → formatPlatformName derivation isn't the nice multi-word form
// ('gitesdefrance' → "Gitesdefrance" would lose the word boundaries; we want "GitesDeFrance").
const BUILTIN_NAME_OVERRIDES = { gitesdefrance: 'GitesDeFrance' };

// Canonical display names of the built-in well-known platforms ('Airbnb', 'Booking', …) derived
// from the shared colour map so they stay in sync. These are always offered in the dropdowns even
// before any reservation or iCal source has used them.
const KNOWN_PLATFORM_NAMES = Object.keys(KNOWN_PLATFORM_COLORS)
  .filter((slug) => !COLOR_ONLY_SLUGS.has(slug))
  .map((slug) => BUILTIN_NAME_OVERRIDES[slug] || formatPlatformName(slug))
  .filter(Boolean);

// specs/tech/owner-read-views.md rule 13 — the payout delay of a platform on any handle, one statement, no model built.
function readPayoutDueDaysIn(database, name) {
  if (isDirectChannel(name)) return DEFAULT_PAYOUT_DUE_DAYS;
  const slug = platformSlug(name);
  if (!slug) return DEFAULT_PAYOUT_DUE_DAYS;
  try {
    const row = database.prepare('SELECT name, payoutDueDays AS d FROM platforms').all()
      .find((p) => platformSlug(p.name) === slug);
    return normalizePayoutDueDays(row && row.d);
  } catch (_) {
    return DEFAULT_PAYOUT_DUE_DAYS;
  }
}

function createPlatformsModel(database) {
  const stmts = {
    listAll: database.prepare(`
      SELECT id, name, commissionAccountNumber, hasVatOnCommission, COALESCE(commissionPercent, 0) AS commissionPercent, color
      FROM platforms
      ORDER BY (name = '${DIRECT_NAME}') DESC, name COLLATE NOCASE ASC
    `),
    findByName: database.prepare(`
      SELECT id, name, commissionAccountNumber, hasVatOnCommission, COALESCE(commissionPercent, 0) AS commissionPercent, color
      FROM platforms WHERE name = ?
    `),
    findById: database.prepare(`
      SELECT id, name, commissionAccountNumber, hasVatOnCommission, COALESCE(commissionPercent, 0) AS commissionPercent, color
      FROM platforms WHERE id = ?
    `),
    insert: database.prepare("INSERT OR IGNORE INTO platforms (name) VALUES (?)"),
    update: database.prepare(`
      UPDATE platforms
         SET commissionAccountNumber = ?,
             hasVatOnCommission = ?
       WHERE id = ?
    `),
    updateCommissionPercent: database.prepare("UPDATE platforms SET commissionPercent = ? WHERE id = ?"),
    updateColor: database.prepare("UPDATE platforms SET color = ? WHERE id = ?"),
    // `updateTouristTax` is prepared lazily (inside setTouristTaxCollection) — the tax columns are
    // absent on minimal test DBs that pre-date the migration, and an eager prepare would throw at
    // model construction and break every platforms-model consumer.
  };

  // specs/settings/settings-fewer-fields.md rule 7 — a platform added starts with what its rules are known to be
  // (`PLATFORM_STARTING_RULES`); the operator edits both afterwards, and a platform already stored is never touched.
  function insertPlatform(canonical) {
    if (stmts.insert.run(canonical).changes !== 1) return;
    const slug = platformSlug(canonical);
    const rules = PLATFORM_STARTING_RULES[slug] || PLATFORM_STARTING_RULES[slug.replace(/com$/, '')];
    if (!rules) return;
    database.prepare('UPDATE platforms SET forbidsGuestChores = ?, relaysGuestEmail = ?, babyBedFree = ? WHERE name = ?')
      .run(rules.forbidsGuestChores ? 1 : 0, rules.relaysGuestEmail ? 1 : 0, rules.babyBedFree ? 1 : 0, canonical);
    // The price rule reads a cached set: a Booking row created by the first stay must count at once, not after a restart.
    if (rules.babyBedFree) refreshBabyBedFreeChannels(database);
  }

  // The catalogue spelling of a platform typed or sent any way (2026-10-27 spec review,
  // specs/platforms/platforms-and-ical-rework.md rule 15): the existing row or built-in name with the same slug, also when
  // the input carries the « .com » of the brand (« Booking.com », `BookingCom` → `Booking`); otherwise
  // the input in its canonical form. `direct` stays `direct`.
  function canonicalName(input) {
    const formatted = formatPlatformName(input);
    if (!formatted || formatted === DIRECT_NAME) return formatted;
    const slug = platformSlug(formatted);
    const candidates = [...stmts.listAll.all().map((r) => r.name), ...KNOWN_PLATFORM_NAMES];
    const bySlug = (s) => candidates.find((n) => platformSlug(n) === s);
    return bySlug(slug) || (slug.length > 3 && slug.endsWith('com') && bySlug(slug.slice(0, -3))) || formatted;
  }

  // The regime column is read apart from the statements above: a database that predates it reads the old « TVA déductible » box.
  const withRegime = (rows) => {
    let byId;
    try {
      byId = new Map(database.prepare('SELECT id, commissionVatRegime FROM platforms').all().map((r) => [r.id, r.commissionVatRegime]));
    } catch (_) {
      byId = new Map();
    }
    return rows.map((row) => ({ ...row, commissionVatRegime: commissionRegimeOf({ ...row, commissionVatRegime: byId.get(row.id) }) }));
  };

  return {
    listAll() {
      return withRegime(stmts.listAll.all());
    },
    // Canonical, deduped list of platform NAMES for the UI dropdowns (reservation form + iCal
    // source form). Union of the built-in well-known platforms and every name stored in the
    // `platforms` table — which is itself topped up from `ical_sources.platformLabel` +
    // `reservations.platform` (see rescan/upsertByName). This is what makes a platform added in a
    // logement's iCal imports show up in the dropdowns. 'direct' is forced first, then alphabetical
    // (case-insensitive). Deduped on the canonical form so 'Airbnb'/'airbnb' collapse to one entry.
    listNames() {
      const byCanonical = new Map(); // lowercased canonical → canonical display name
      for (const raw of [...KNOWN_PLATFORM_NAMES, ...stmts.listAll.all().map((r) => r.name)]) {
        const canonical = formatPlatformName(raw);
        if (!canonical) continue;
        const key = canonical.toLowerCase();
        if (!byCanonical.has(key)) byCanonical.set(key, canonical);
      }
      return [...byCanonical.values()].sort((a, b) => {
        if (a.toLowerCase() === DIRECT_NAME) return -1;
        if (b.toLowerCase() === DIRECT_NAME) return 1;
        return a.localeCompare(b, 'fr', { sensitivity: 'base' });
      });
    },
    findByName(name) {
      if (name == null || name === '') return null;
      const row = stmts.findByName.get(String(name));
      return row ? withRegime([row])[0] : null;
    },
    // The platform row a stay's `platform` string names, whatever its spelling (case, accents, « .com »): the one
    // its tourist-tax mode and commission settings are read from.
    findForStay(name) {
      const slug = platformSlug(name);
      if (!slug || slug === DIRECT_NAME) return null;
      const row = stmts.listAll.all().find((p) => platformSlug(p.name) === slug);
      return row ? withRegime([row])[0] : null;
    },
    findById(id) {
      if (id == null) return null;
      const row = stmts.findById.get(Number(id));
      return row ? withRegime([row])[0] : null;
    },
    // specs/platforms/normalize-platform-names.md §3.2 rule 10 — belt-and-suspenders: format the input
    // even though the model's callers (propertyIcalModel + reservationsModel) already feed a
    // canonical string. Guards against a future caller that bypasses those hooks.
    upsertByName(name) {
      const canonical = formatPlatformName(name);
      if (canonical == null || canonical === '') return null;
      insertPlatform(canonical);
      return stmts.findByName.get(canonical) || null;
    },
    canonicalName,
    // Register, in their catalogue spelling, every platform `ical_sources.platformLabel` and
    // `reservations.platform` name that no row covers yet (same slug), so a platform that appeared since
    // the last boot — a reservation, an intake, an import — lands on the « Plateformes » page. Idempotent.
    // Returns the number of new platforms so the accounting refresh can flash « +N nouvelles plateformes ».
    rescan() {
      const known = new Set(stmts.listAll.all().map((r) => platformSlug(r.name)));
      const used = database.prepare(`
        SELECT platformLabel AS name FROM ical_sources WHERE platformLabel IS NOT NULL AND platformLabel != ''
        UNION
        SELECT platform AS name FROM read_reservations WHERE platform IS NOT NULL AND platform != '' AND LOWER(platform) != 'direct'
      `).all();
      let inserted = 0;
      for (const { name } of used) {
        const canonical = canonicalName(name);
        const slug = platformSlug(canonical);
        if (!slug || slug === DIRECT_NAME || known.has(slug)) continue;
        insertPlatform(canonical);
        known.add(slug);
        inserted += 1;
      }
      return inserted;
    },
    // Guard against editing the Direct row. The spec says Direct fields are server-side
    // ignored — never written. Returns the unchanged row, mirroring update()'s contract.
    // `commissionVatRegime` (specs/platforms/platform-host-statement-and-commission-vat.md rule 13) wins; the old box alone still answers for one release
    // (`true` → `fr_vat`; `false` only leaves `fr_vat`). The old column follows the regime, so a rollback reads what the operator chose.
    update({ id, commissionAccountNumber, hasVatOnCommission, commissionVatRegime }) {
      const row = stmts.findById.get(Number(id));
      if (!row) return null;
      if (row.name === DIRECT_NAME) return row;
      const account = commissionAccountNumber == null || commissionAccountNumber === ''
        ? null
        : String(commissionAccountNumber);
      const legacyBox = hasVatOnCommission === true || Number(hasVatOnCommission) === 1;
      const current = commissionRegimeOf(withRegime([row])[0]);
      let regime = current;
      if (COMMISSION_REGIMES.includes(commissionVatRegime)) regime = commissionVatRegime;
      else if (hasVatOnCommission !== undefined) regime = legacyBox ? 'fr_vat' : (current === 'fr_vat' ? 'no_vat' : current);
      stmts.update.run(account, regime === 'fr_vat' ? 1 : 0, Number(id));
      try {
        database.prepare('UPDATE platforms SET commissionVatRegime = ? WHERE id = ?').run(regime, Number(id));
      } catch (_) {
        // A database that predates the column keeps the old box, written above.
      }
      return this.findById(id);
    },

    // Non-direct platforms with their commission % (specs/platforms/platform-price-from-commission.md §3.1).
    listWithCommission() {
      return stmts.listAll.all()
        .filter((p) => p.name !== DIRECT_NAME)
        .map((p) => ({ id: p.id, name: p.name, commissionPercent: Number(p.commissionPercent) || 0 }));
    },

    // Set a platform's global commission %: refused (null, nothing written) outside [0, 99.99], never
    // clamped (specs/settings/settings-input-guards.md rules 30, 48) — plugins reach this method too.
    // The Direct row is editable too
    // since specs/pricing/tariff-recipes.md §3.6 rule 32: it carries the booking-engine fee (Lodgify 5 %)
    // that the direct displayed price must cover.
    setCommissionPercent(id, commissionPercent) {
      const row = stmts.findById.get(Number(id));
      if (!row) return null;
      const parsed = parseBoundedNumber(commissionPercent, PLATFORM_LIMITS.commissionPercent);
      if (parsed.error) return null;
      stmts.updateCommissionPercent.run(parsed.value, Number(id));
      return stmts.findById.get(Number(id));
    },

    // ── Global per-platform colour (specs/platforms/platforms-and-ical-rework.md §3 rules 5-6) ─────────────
    // Resolution everywhere: custom `platforms.color` → built-in `KNOWN_PLATFORM_COLORS[slug]` → grey.

    // Resolved display colour for a platform name/key.
    getColor(name) {
      const slug = platformSlug(name);
      const row = stmts.listAll.all().find((p) => platformSlug(p.name) === slug);
      return resolveColor(name, row && row.color);
    },

    // One-pass resolver for a list of stays: platform name → resolved colour, a single read of the
    // registry instead of one per row (specs/planning/calendar-property-parity.md rule 3).
    colorResolver() {
      const customBySlug = new Map(stmts.listAll.all().map((p) => [platformSlug(p.name), p.color]));
      return (name) => resolveColor(name, customBySlug.get(platformSlug(name)));
    },

    // Set (or clear) a platform's global colour. Upserts the platform row by canonical name so a
    // never-used built-in can still be recoloured. A colour equal to the built-in brand colour (or
    // empty) clears the override (stored NULL) so the platform tracks the built-in default again.
    setColor(name, hex) {
      const canonical = canonicalName(name);
      const slug = platformSlug(canonical);
      if (!slug) return null;
      let row = stmts.listAll.all().find((p) => platformSlug(p.name) === slug);
      if (!row) {
        insertPlatform(canonical);
        row = stmts.findByName.get(canonical);
        if (!row) return null;
      }
      const chosen = String(hex || '').trim();
      const builtin = KNOWN_PLATFORM_COLORS[slug] || '';
      const store = !chosen || chosen.toLowerCase() === builtin.toLowerCase() ? null : chosen;
      stmts.updateColor.run(store, row.id);
      return { id: row.id, name: row.name, color: resolveColor(row.name, store) };
    },

    // The platform's GLOBAL tourist-tax 3-way mode ('platform' | 'platform_reversed' | 'owner').
    getTouristTaxCollection(name) {
      const slug = platformSlug(name);
      if (slug === DIRECT_NAME) return 'owner'; // direct: we collect + remit (no platform notion)
      // The tax flags are read here, not through `stmts.listAll`, which does not select them
      // (they are absent on minimal test DBs) — without them every platform read as 'platform'.
      let row;
      try {
        row = database.prepare('SELECT name, collectsTouristTax, touristTaxRemittedByPlatform FROM platforms').all()
          .find((p) => platformSlug(p.name) === slug);
      } catch (_) {
        return 'platform';
      }
      // A key an iCal source wrote (`booking.com`, a label the platform row does not carry): the engine's own resolver names the platform.
      if (!row) return touristTaxModeOf(database, name);
      return flagsToTouristTaxCollection(row.collectsTouristTax, row.touristTaxRemittedByPlatform);
    },

    // Set the platform's GLOBAL tourist-tax mode. Upserts the platform row by canonical name (so a
    // never-synced built-in can still be configured) and applies to every property at once.
    setTouristTaxCollection(name, mode) {
      const slug = platformSlug(name);
      if (!slug || slug === DIRECT_NAME) return null; // direct has no platform-tax notion
      let row = stmts.listAll.all().find((p) => platformSlug(p.name) === slug);
      if (!row) {
        const canonical = formatPlatformName(name) || String(name).trim();
        if (!canonical) return null;
        insertPlatform(canonical);
        row = stmts.findByName.get(canonical);
        if (!row) return null;
      }
      const flags = touristTaxCollectionToFlags(mode);
      database.prepare('UPDATE platforms SET collectsTouristTax = ?, touristTaxRemittedByPlatform = ? WHERE id = ?')
        .run(flags.collectsTouristTax, flags.touristTaxRemittedByPlatform, row.id);
      return { id: row.id, name: row.name, touristTaxCollection: flagsToTouristTaxCollection(flags.collectsTouristTax, flags.touristTaxRemittedByPlatform) };
    },

    // specs/platforms/platform-deposit-toggle.md — GLOBAL per-platform "takes an acompte?" flag. Read defensively
    // (column absent on minimal test DBs → 0). `direct` always returns 0 (it has its own deposit flow).
    getDepositMode(name) {
      const slug = platformSlug(name);
      if (slug === DIRECT_NAME) return 0;
      try {
        const row = database.prepare('SELECT platformTakesDeposit AS d FROM platforms WHERE name = ? COLLATE NOCASE').get(String(name));
        return row && Number(row.d) === 1 ? 1 : 0;
      } catch (_) {
        return 0;
      }
    },

    // Set the platform's GLOBAL acompte flag. Upserts the platform row by canonical name (mirrors
    // setTouristTaxCollection) so a never-synced built-in can be configured. `direct` is rejected.
    setDepositMode(name, takesDeposit) {
      const slug = platformSlug(name);
      if (!slug || slug === DIRECT_NAME) return null;
      let row = stmts.listAll.all().find((p) => platformSlug(p.name) === slug);
      if (!row) {
        const canonical = formatPlatformName(name) || String(name).trim();
        if (!canonical) return null;
        insertPlatform(canonical);
        row = stmts.findByName.get(canonical);
        if (!row) return null;
      }
      const value = takesDeposit === true || Number(takesDeposit) === 1 ? 1 : 0;
      database.prepare('UPDATE platforms SET platformTakesDeposit = ? WHERE id = ?').run(value, row.id);
      return { id: row.id, name: row.name, platformTakesDeposit: value };
    },

    // specs/platforms/platform-payout-due-date.md — GLOBAL per-platform payout delay, in days after the guest
    // leaves. Read defensively (column absent on minimal/pre-migration test DBs → the default), and
    // never for an own channel: `direct` and `Lodgify` are paid by the guest, not by a platform.
    // Matched by SLUG, not by `name COLLATE NOCASE`: an iCal-imported reservation stores the source's
    // platformKey (`gites-de-france`) while the catalogue row is named `GitesDeFrance`. A name-based
    // lookup would miss it and silently hand back the default — i.e. the per-platform setting would
    // never reach the very reservations it exists for.
    getPayoutDueDays(name) {
      return readPayoutDueDaysIn(database, name);
    },

    // Set the platform's GLOBAL payout delay. Upserts by canonical name (mirrors setDepositMode) so a
    // never-synced built-in can be configured. Own channels are rejected: they have no payout to wait
    // for. `days` must already be a validated integer — the controller owns the boundary check.
    setPayoutDueDays(name, days) {
      const slug = platformSlug(name);
      if (!slug || isDirectChannel(name)) return null;
      let row = stmts.listAll.all().find((p) => platformSlug(p.name) === slug);
      if (!row) {
        const canonical = formatPlatformName(name) || String(name).trim();
        if (!canonical) return null;
        insertPlatform(canonical);
        row = stmts.findByName.get(canonical);
        if (!row) return null;
      }
      const value = normalizePayoutDueDays(days);
      database.prepare('UPDATE platforms SET payoutDueDays = ? WHERE id = ?').run(value, row.id);
      return { id: row.id, name: row.name, payoutDueDays: value };
    },

    // « Compté comme vente directe » (specs/plugins/plugins-phase-p-productisation.md rule 19). Guarded: a
    // database without the column counts `direct` alone.
    countsAsDirectIds() {
      try {
        return new Set(database.prepare('SELECT id FROM platforms WHERE countsAsDirect = 1').all().map((r) => Number(r.id)));
      } catch {
        return new Set();
      }
    },

    setCountsAsDirect(id, on) {
      database.prepare('UPDATE platforms SET countsAsDirect = ? WHERE id = ?').run(on ? 1 : 0, Number(id));
    },

    /** The cached set `isDirectChannel` reads, re-read after a save. */
    refreshDirectChannels() {
      refreshDirectChannels(database);
    },

    // « Sans corvées de départ » (specs/platforms/airbnb-no-checkout-chores.md rule 8). Guarded like
    // `countsAsDirectIds`: a database without the column has no such channel.
    choreFreeIds() {
      try {
        return new Set(database.prepare('SELECT id FROM platforms WHERE forbidsGuestChores = 1').all().map((r) => Number(r.id)));
      } catch {
        return new Set();
      }
    },

    setForbidsGuestChores(id, on) {
      database.prepare('UPDATE platforms SET forbidsGuestChores = ? WHERE id = ?').run(on ? 1 : 0, Number(id));
    },

    /** The cached set `isChoreFreeChannel` reads, re-read after a save. */
    refreshChoreFreeChannels() {
      refreshChoreFreeChannels(database);
    },

    // « Lit bébé gratuit » (specs/options/baby-bed-supplement.md rules 20-21). Guarded like `choreFreeIds`.
    babyBedFreeIds() {
      try {
        return new Set(database.prepare('SELECT id FROM platforms WHERE babyBedFree = 1').all().map((r) => Number(r.id)));
      } catch {
        return new Set();
      }
    },

    setBabyBedFree(id, on) {
      database.prepare('UPDATE platforms SET babyBedFree = ? WHERE id = ?').run(on ? 1 : 0, Number(id));
    },

    /** The cached set `isBabyBedFreeChannel` reads, re-read after a save. */
    refreshBabyBedFreeChannels() {
      refreshBabyBedFreeChannels(database);
    },

    // « Adresse e-mail relais » and « Où laisser un avis » (specs/platforms/platform-settings-relay-and-review.md
    // rules 1-4). Guarded like `choreFreeIds`: a database without the columns has neither.
    guestContactById() {
      try {
        return new Map(database.prepare('SELECT id, relaysGuestEmail, reviewWhereFr, reviewWhereEn FROM platforms').all()
          .map((r) => [Number(r.id), r]));
      } catch {
        return new Map();
      }
    },

    setRelaysGuestEmail(id, on) {
      database.prepare('UPDATE platforms SET relaysGuestEmail = ? WHERE id = ?').run(on ? 1 : 0, Number(id));
    },

    setReviewWhere(id, { fr, en }) {
      const clean = (v) => (String(v ?? '').trim() || null);
      database.prepare('UPDATE platforms SET reviewWhereFr = ?, reviewWhereEn = ? WHERE id = ?').run(clean(fr), clean(en), Number(id));
    },

    /** The cached set and map `isRelayChannel` / `platformReviewWhere` read, re-read after a save. */
    refreshGuestContactChannels() {
      refreshGuestContactChannels(database);
    },

    // Every per-platform COMMERCIAL setting in one list, for the « Plateformes » settings page
    // (specs/settings/settings-rationalization.md rule 17). A value that does not apply to a channel is null:
    // `direct` has no deposit / tourist-tax / payout notion, and an own channel (Lodgify) no payout.
    listSettings() {
      const counted = this.countsAsDirectIds();
      const choreFree = this.choreFreeIds();
      const babyBedFree = this.babyBedFreeIds();
      const contact = this.guestContactById();
      return stmts.listAll.all().map((p) => {
        const isDirect = platformSlug(p.name) === DIRECT_NAME;
        const ownChannel = isDirectChannel(p.name);
        return {
          id: p.id,
          name: p.name,
          isDirect,
          countsAsDirect: isDirect || counted.has(Number(p.id)),
          // The own channels ask what the operator decides: never a platform rule.
          forbidsGuestChores: ownChannel ? null : choreFree.has(Number(p.id)),
          babyBedFree: ownChannel ? null : babyBedFree.has(Number(p.id)),
          relaysGuestEmail: ownChannel ? null : Number((contact.get(Number(p.id)) || {}).relaysGuestEmail) === 1,
          reviewWhereFr: ownChannel ? null : ((contact.get(Number(p.id)) || {}).reviewWhereFr || ''),
          reviewWhereEn: ownChannel ? null : ((contact.get(Number(p.id)) || {}).reviewWhereEn || ''),
          color: resolveColor(p.name, p.color),
          commissionPercent: Number(p.commissionPercent) || 0,
          takesDeposit: isDirect ? null : this.getDepositMode(p.name) === 1,
          touristTaxCollection: isDirect ? null : this.getTouristTaxCollection(p.name),
          payoutDueDays: ownChannel ? null : this.getPayoutDueDays(p.name),
        };
      });
    },

    // Custom colour OVERRIDES only (platforms with a non-NULL `color`), keyed by slug. Consumed by the
    // calendar colour endpoint as `customColors` (the client already knows the built-in defaults).
    colorMap() {
      const map = {};
      for (const p of stmts.listAll.all()) {
        const color = String(p.color || '').trim();
        if (!color) continue;
        const slug = platformSlug(p.name);
        if (slug) map[slug] = color;
      }
      return map;
    },

    // Merged per-property platform list (specs/platforms/platforms-and-ical-rework.md §3 rule 2 + §4.3). Every
    // platform (built-ins ∪ DB registry, incl. `direct`) joined with THIS property's `ical_sources`
    // config (matched by slug on platformKey/platformLabel/name). A platform with no source row still
    // appears: empty URL, no sync, tax = default (platform collects), not disabled.
    // `listingId` (grouped-platform-listings rule 4): the calendars of a grouped listing, filed under its lead; a property's own list never shows them.
    listForProperty(propertyId, listingId = null) {
      const names = this.listNames();
      const platformRows = stmts.listAll.all();
      const colorBySlug = new Map(platformRows.map((p) => [platformSlug(p.name), p.color]));
      // GLOBAL tourist-tax mode per platform (specs/tourist-tax/per-platform-tourist-tax-three-way.md). Read
      // defensively — the columns are absent on minimal test DBs that pre-date the migration.
      const taxBySlug = new Map();
      try {
        for (const r of database.prepare('SELECT name, collectsTouristTax AS c, touristTaxRemittedByPlatform AS r FROM platforms').all()) {
          taxBySlug.set(platformSlug(r.name), r);
        }
      } catch (_) { /* tax columns missing → every platform falls back to the 'platform' default */ }
      // specs/platforms/platform-deposit-toggle.md — GLOBAL per-platform "takes an acompte?" flag. Read
      // defensively (column absent on minimal/pre-migration test DBs → default 0 = no acompte).
      const depositBySlug = new Map();
      try {
        for (const r of database.prepare('SELECT name, platformTakesDeposit AS d FROM platforms').all()) {
          depositBySlug.set(platformSlug(r.name), Number(r.d) === 1 ? 1 : 0);
        }
      } catch (_) { /* column missing → every platform falls back to 0 (no acompte) */ }
      // specs/platforms/platform-payout-due-date.md — GLOBAL per-platform payout delay. Same defensive read:
      // a DB predating the column falls back to the default for every platform.
      const payoutBySlug = new Map();
      try {
        for (const r of database.prepare('SELECT name, payoutDueDays AS d FROM platforms').all()) {
          payoutBySlug.set(platformSlug(r.name), normalizePayoutDueDays(r.d));
        }
      } catch (_) { /* column missing → every platform falls back to the default delay */ }
      // Prepared lazily: this model is constructed on minimal test DBs that have no `ical_sources`
      // table; only this per-property merge actually needs it.
      const sources = database.prepare(`
        SELECT *, id AS sourceId
          FROM ical_sources
         WHERE propertyId = ? AND ifnull(listingId, 0) = ?
         ORDER BY id DESC
      `).all(Number(propertyId), listingId == null ? 0 : Number(listingId));
      // Most-recent source wins when a property somehow has duplicate rows for one platform.
      const sourceBySlug = new Map();
      for (const s of sources) {
        for (const candidate of [s.platformKey, s.platformLabel, s.name]) {
          const slug = platformSlug(candidate);
          if (slug && !sourceBySlug.has(slug)) sourceBySlug.set(slug, s);
        }
      }
      return names.map((name) => {
        const slug = platformSlug(name);
        const source = sourceBySlug.get(slug) || null;
        return {
          platformKey: source ? source.platformKey : slug,
          platformLabel: name,
          color: resolveColor(name, colorBySlug.get(slug)),
          isDirect: slug === DIRECT_NAME,
          // specs/platforms/platform-payout-due-date.md rule 26 — `isDirect` above means « the Direct row »;
          // this one means « an OWN channel », which also covers Lodgify (the guest pays us, through
          // Lodgify). Everything that must not apply to an own channel — the payout delay, the
          // payout-overdue alert — tests THIS flag, never `isDirect`.
          isDirectChannel: isDirectChannel(name),
          // Built-in (default) platform — present out of the box, can't be removed from the list. Only
          // custom-added platforms expose the "réinitialiser la configuration" (delete) action.
          isBuiltIn: Boolean(KNOWN_PLATFORM_COLORS[slug]),
          url: source ? (source.url || '') : '',
          // specs/tourist-tax/per-platform-tourist-tax-three-way.md — the tourist-tax mode is GLOBAL per platform
          // (read from `platforms`, not the per-property source). The 3-way string the UI Select binds
          // to; no platform row / missing columns → 'platform' (the platform collects + remits itself).
          touristTaxCollection: (() => {
            const t = taxBySlug.get(slug);
            return t ? flagsToTouristTaxCollection(t.c, t.r) : 'platform';
          })(),
          collectsTouristTax: (() => {
            const t = taxBySlug.get(slug);
            return t ? Number(t.c) : 1;
          })(),
          // specs/platforms/platform-deposit-toggle.md — GLOBAL per-platform acompte flag (0 = no acompte, default).
          platformTakesDeposit: slug === DIRECT_NAME ? 0 : (depositBySlug.get(slug) || 0),
          // specs/platforms/platform-payout-due-date.md — days after departure the platform is expected to pay.
          payoutDueDays: payoutBySlug.has(slug) ? payoutBySlug.get(slug) : DEFAULT_PAYOUT_DUE_DAYS,
          // specs/platforms/ical-import-hardening.md rule 10 — a boolean: a number `0` rendered as text.
          disabled: source ? Number(source.disabled) === 1 : false,
          // Rule 2 — a stopped source (`isActive = 0`) is shown as such and offers no sync.
          isActive: source ? Number(source.isActive) !== 0 : true,
          // specs/platforms/lodgify-decommission.md §3 rule 16 — the feed marks every stay « CLOSED - Not available ».
          // No source yet (or a pre-migration row): what a new source would start with.
          feedMarksStaysClosed: source && source.feedMarksStaysClosed != null
            ? Number(source.feedMarksStaysClosed) === 1
            : defaultMarksStaysClosed(slug, name),
          sourceId: source ? source.sourceId : null,
          lastSyncAt: source ? source.lastSyncAt : null,
          lastSyncStatus: source ? source.lastSyncStatus : null,
          lastSyncMessage: source ? source.lastSyncMessage : null,
          // Per-category counts for the visual "État" cell (null when never synced / pre-migration).
          syncCounts: source ? parseSyncCounts(source.lastSyncCounts) : null,
          // Rule 9 — the line the row prints, ready to render.
          syncStatus: describeIcalSync({
            url: source ? source.url : '',
            isActive: source ? source.isActive : 1,
            lastSyncAt: source ? source.lastSyncAt : null,
            lastSyncStatus: source ? source.lastSyncStatus : null,
            lastSyncMessage: source ? source.lastSyncMessage : null,
            syncCounts: source ? parseSyncCounts(source.lastSyncCounts) : null,
          }),
        };
      });
    },
  };
}

const defaultModel = createPlatformsModel(db);
defaultModel.create = createPlatformsModel;
defaultModel.DIRECT_NAME = DIRECT_NAME;
defaultModel.readPayoutDueDaysIn = readPayoutDueDaysIn;

module.exports = defaultModel;
