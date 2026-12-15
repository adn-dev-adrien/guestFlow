// Properties model — property CRUD (+ enriched detail), pricing rules (+ overlap + apply-to),
// documents, option linkage, and platform colours. SQL moved verbatim from routes/properties.js.

const db = require('../../../database');
const optionsModel = require('./optionsModel');
const resourcesModel = require('./resourcesModel');
const { sentenceCase } = require('../../emails/utils/textFormatters');
const { heldStays, EVER } = require('../../reservations/utils/stayHolds');
const { groupOptionsByCategory } = require('../utils/optionGrouping');
const { isClientVisibleOption } = require('../utils/optionVisibility');
const {
  normalizeDateRanges,
  getBoundsFromDateRanges,
  parseRuleDateRanges,
  addDaysToIsoDate,
  normalizeProgressiveTiers,
} = require('../../pricing/utils/pricing');
const { grossFromNet } = require('../../pricing/utils/pricing/platformPrice');
const settingsProvider = require('../../reservations/ports/settingsProvider');
const { normalizeExtraGuestTiers } = require('../../reservations/utils/extraGuestTiers');
const { rangesWindowMessage } = require('../../reservations/utils/stayDates');

// Rule 4 of specs/options/option-day-evening-prices.md — an option priced by moment shows its Journée · Semaine price, never the lodging's. A minimal test schema has no such column.
const MOMENT_COLUMN = new WeakMap();
function pricedByMoment(handle) {
  if (!MOMENT_COLUMN.has(handle)) {
    let present = false;
    try { present = handle.prepare('PRAGMA table_info(options)').all().some((column) => column.name === 'momentPricing'); } catch { present = false; }
    MOMENT_COLUMN.set(handle, present);
  }
  return MOMENT_COLUMN.get(handle);
}
const { formatDateNumeric } = require('../../../shared/dateFr');
const { isDirectChannel, formatPlatformName } = require('../../calendar/utils/platformNameFormat');
const { positiveId } = require('../../emails/utils/bodyText');
const { normalizePlatformKey } = require('../../calendar/utils/icalParser');
const { KNOWN_PLATFORM_COLORS, isBuiltinColor } = require('../../calendar/constants/platformColors');
const { textColorFor } = require('../../emails/utils/colorContrast');
const platformsModel = require('../../calendar/models/platformsModel');
const { platformDisplay } = require('../../calendar/utils/platformDisplay');
const { saveOptimizedPhoto, removeUploadedFile } = require('../utils/propertyUploads');
const { publicDocument, removeDocumentFile, downloadUrl, PRIVATE_PREFIX } = require('../utils/propertyDocumentFiles');
const { answeredFlag, withoutPending } = require('../utils/propertyFacts');
const { documentFieldsRefusal, documentDisplayName, EMAIL_HOOK_MAX_LENGTH } = require('../utils/propertyValidation');
const propertyArticle = require('../utils/propertyArticle');
const { resolvePoolSeason, poolSeasonModeOf } = require('../../pricing/utils/poolSeason');
const { PROPERTY_LIMITS, parseBoundedNumber } = require('../../settings/utils/inputLimits');
const {
  carriesMoney, historyBlocker, idsOfOwner, withConvertedDevis, bookingMoneyBlocker, PROPERTY_MONEY_MESSAGE,
  cautionBlocker,
} = require('../../clients/utils/deletionGuard');
const orphanClientsModel = require('../../clients/models/orphanClientsModel');
const { PROPERTY_ORDER_SQL } = require('../utils/propertyOrder');

// Multipart/FormData sends every field as a string, and "false"/"0" are truthy — so booleans must be
// coerced explicitly to a 0/1 bit for INTEGER columns.
function toBit(v) {
  return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
}

// Canonical French articles for "votre séjour <article> <name>" in client emails
// (specs/emails/email-automation.md §3 rule 13). Anything off-list falls back to 'au'.
// « à » introduces a name that carries its own article (« à La Granja », « à L'Estiva ») —
// specs/emails/guest-email-sequence.md §5.
const VALID_NAME_ARTICLES = ['au', 'à la', "à l'", 'aux', 'à'];
// A property name is a proper name: trimmed, never re-cased — sentence-casing turned « La Granja »
// into « La granja » (specs/emails/guest-email-sequence.md §5).
function propertyName(value) {
  return String(value == null ? '' : value).trim();
}

// specs/emails/guest-email-sequence.md §6.2 — the facts the guest emails read. Each is written only when
// the payload carries it, so an older client form never resets them.
const EMAIL_FACT_FIELDS = [
  { key: 'emailHook', coerce: (v) => String(v == null ? '' : v).trim() },
  { key: 'emailHookEn', coerce: (v) => String(v == null ? '' : v).trim() },
  { key: 'parkingDistanceMeters', coerce: (v) => Math.max(0, Math.round(Number(v) || 0)) },
  { key: 'hasWifi', coerce: toBit },
  // specs/emails/guest-email-texts-made-simple.md rules 28 and 34.
  { key: 'poolSeasonStart', coerce: (v) => String(v == null ? '' : v).trim() },
  { key: 'poolSeasonEnd', coerce: (v) => String(v == null ? '' : v).trim() },
  { key: 'cleaningIncluded', coerce: (v) => { const f = answeredFlag(v); return f == null ? null : Number(f); } },
  { key: 'towelsProvided', coerce: (v) => { const f = answeredFlag(v); return f == null ? null : Number(f); } },
  { key: 'bedLinenProvided', coerce: (v) => { const f = answeredFlag(v); return f == null ? null : Number(f); } },
];
// The form field that answers each pending fact (rule 28).
const FACT_OF_FIELD = { defaultCautionAmount: 'caution', cleaningIncluded: 'cleaning', towelsProvided: 'towels', bedLinenProvided: 'linen' };


// A field a form really sent: present and not empty (a FormData carries an empty input as '').
// specs/guest-app/guest-app-arrival-time.md rule 6 — « Arrivée au plus tard »: the stored value stays when the save sends none (blank included), and a default
// arrival moved past it lifts it, so the pair never inverts on a field the save did not send.
const latestCheckInOf = (body, sentBody, existing) => {
  const latest = sentBody.latestCheckIn && String(sentBody.latestCheckIn).trim() ? sentBody.latestCheckIn : ((existing && existing.latestCheckIn) || '17:00');
  const from = body.defaultCheckIn || '15:00';
  return latest < from ? from : latest;
};
const sent = (body, key) => Object.prototype.hasOwnProperty.call(body, key) && body[key] != null && String(body[key]).trim() !== '';

function normalizeNameArticle(value) {
  const v = String(value || '').trim();
  return VALID_NAME_ARTICLES.includes(v) ? v : 'au';
}

// specs/pricing/tariff-recipes.md §3.6 — the extra-guest supplement is billed per stay (legacy, every
// existing property) or per night with the season's discount curve (recipe-driven properties).
const VALID_EXTRA_GUEST_UNITS = ['per_stay', 'per_night'];
function normalizeExtraGuestUnit(value, fallback = 'per_stay') {
  return VALID_EXTRA_GUEST_UNITS.includes(value) ? value : fallback;
}

// specs/payments/payment-schedule-and-cancellation.md §3 — the three delays that drive the payment schedule.
// The boundary refuses a bad value (specs/settings/settings-input-guards.md rules 9-12); what is written is the
// value it accepted, parsed the way it was validated. Only an ABSENT field (null / undefined / '') keeps
// the stored value — or the policy default on creation — so a partial payload never resets a delay.
// 0 is legitimate ("due the same day").
const DELAY_DEFAULTS = { depositDueDays: 7, balanceDaysBefore: 30, cancelAfterBalanceDueDays: 7 };
// The model holds the same bounds as the boundary (rule 48): a plugin calling it directly cannot store
// 400 days. A refused value leaves the stored one in place, which is also what an unchanged legacy value
// sent back means (rule 11).
function delayOf(body, key, stored) {
  const fallback = stored == null ? DELAY_DEFAULTS[key] : Number(stored);
  const raw = body[key];
  if (raw == null || String(raw).trim() === '') return fallback;
  const parsed = parseBoundedNumber(raw, PROPERTY_LIMITS[key]);
  return parsed.error ? fallback : parsed.value;
}
// With the acompte off its delay is hidden and not validated (rule 9): the stored one stays.
const depositDueDaysOf = (body, stored) => (toBit(body.depositEnabled) ? delayOf(body, 'depositDueDays', stored) : (stored == null ? DELAY_DEFAULTS.depositDueDays : Number(stored)));
const balanceDaysBeforeOf = (body, stored) => delayOf(body, 'balanceDaysBefore', stored);
const cancelAfterBalanceDueDaysOf = (body, stored) => delayOf(body, 'cancelAfterBalanceDueDays', stored);

// `pricing_rules.extraGuestTiers` is a JSON TEXT column; a malformed value must degrade to "no
// tiers" (the single price applies) rather than throw on a page load.
function parseTiersColumn(value) {
  if (Array.isArray(value)) return value;
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Store a tier table, or NULL when there is nothing usable — NULL is what every existing row holds
// and means « the single extraGuestPrice applies », so a bad payload can never silently re-price.
function serializeTiers(value) {
  const normalized = normalizeExtraGuestTiers(parseTiersColumn(value));
  return normalized ? JSON.stringify(normalized) : null;
}

// Maximum stay in nights; NULL/blank/0 = unlimited (what every existing property carries).
function normalizeMaxNights(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

// Changeover weekday: JS convention (0 = dimanche … 6 = samedi); NULL/blank = unrestricted.
function normalizeChangeoverDay(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 0 && n <= 6 ? n : null;
}

// Optional non-negative REAL columns (net targets, per-season extra-guest price): blank = NULL = inherit.
function normalizeOptionalMoney(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// Subtract a set of closure ranges from a season's date ranges — DISPLAY ONLY (spec §3.4 rule 25ter).
// A range entirely inside a closure disappears; one that straddles a boundary is trimmed; one split
// in two by a closure yields two visible pieces. Per-range overrides ride along on each piece. Pure.
function subtractClosuresFromRanges(ranges, closures) {
  if (!Array.isArray(closures) || closures.length === 0) return (ranges || []).map((r) => ({ ...r }));
  let out = (ranges || []).map((r) => ({ ...r }));
  for (const closure of closures) {
    const next = [];
    for (const range of out) {
      if (range.endDate < closure.startDate || range.startDate > closure.endDate) { next.push(range); continue; }
      if (range.startDate < closure.startDate) {
        next.push({ ...range, endDate: addDaysToIsoDate(closure.startDate, -1) });
      }
      if (range.endDate > closure.endDate) {
        next.push({ ...range, startDate: addDaysToIsoDate(closure.endDate, 1) });
      }
      // fully covered → dropped
    }
    out = next;
  }
  return out.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

// A per-range `minNights` is only stored when it OVERRIDES the season default; a value equal to the
// season-level `minNights` is dropped so the range simply inherits (specs/pricing/pricing-min-nights-per-range.md).
// A season label typed by the operator is tidied; one declared by a tariff recipe is left alone.
// `sentenceCase` would lower-case « Nouvel An » to « Nouvel an », and the recipe apply — which
// compares what it wrote against what it declares — would then diff for ever.
function seasonLabel(body, label) {
  const raw = String(label ?? '').trim();
  if (body.labelFromRecipe) return raw || 'Standard';
  return sentenceCase(label || 'Standard');
}

function stripRangeMinEqualToDefault(ranges, seasonMinNights) {
  const seasonMin = Math.max(1, Number(seasonMinNights || 1));
  return (ranges || []).map((range) => {
    if (Number(range?.minNights) === seasonMin) {
      const { minNights, ...rest } = range;
      return rest;
    }
    return range;
  });
}

// Carve a selected period [selStart, selEnd] out of every season's date ranges and (re)attach it to a
// target season with its own `minNights` — the engine of the "calendar season painting" feature
// (specs/pricing/pricing-min-nights-per-range.md). PURE (no DB) so it is unit-testable.
//
//   rules     : raw pricing_rules rows (id, label, pricePerNight, pricingMode, progressiveTiers,
//               dateRanges JSON, color, minNights, …)
//   selection : { startDate, endDate, minNights, target } where target is
//               { mode:'existing', ruleId } | { mode:'new', label, color, pricePerNight, pricingMode }
//
// Returns { updatedRules:[{id,dateRanges,startDate,endDate}], deletedRuleIds:[id], newRule|null }.
// A range fully containing the period is split into the two surrounding sub-ranges (kept on the same
// season, each preserving its own min); a season emptied by the carve is flagged for deletion. Seasons
// with no explicit ranges (legacy catch-all) are left untouched. Disjointness across seasons is
// preserved because the period is removed from every season before being re-attached to the target.
function computeDateRangeAssignment(rules, selection) {
  const { startDate: selStart, endDate: selEnd, minNights, target } = selection;
  const dayBefore = (iso) => addDaysToIsoDate(iso, -1);
  const dayAfter = (iso) => addDaysToIsoDate(iso, 1);
  const rangeKeyMin = (range) => (range && range.minNights != null ? Number(range.minNights) : null);

  // Merge overlapping/adjacent ranges that carry the SAME per-range min (absent === absent).
  const mergeRanges = (ranges) => {
    const sorted = ranges
      .filter((r) => r.startDate && r.endDate)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    const out = [];
    for (const r of sorted) {
      const prev = out[out.length - 1];
      if (prev && rangeKeyMin(prev) === rangeKeyMin(r) && r.startDate <= dayAfter(prev.endDate)) {
        if (r.endDate > prev.endDate) prev.endDate = r.endDate;
      } else {
        out.push({ ...r });
      }
    }
    return out;
  };

  // Remove [selStart, selEnd] from a single range, keeping the surrounding parts (with their own min).
  const carveRange = (r) => {
    if (r.endDate < selStart || r.startDate > selEnd) return [r];
    const parts = [];
    const carryMin = r.minNights != null ? { minNights: Number(r.minNights) } : {};
    if (r.startDate <= dayBefore(selStart)) {
      parts.push({ startDate: r.startDate, endDate: dayBefore(selStart), ...carryMin });
    }
    if (dayAfter(selEnd) <= r.endDate) {
      parts.push({ startDate: dayAfter(selEnd), endDate: r.endDate, ...carryMin });
    }
    return parts;
  };

  const targetRuleId = target.mode === 'existing' ? Number(target.ruleId) : null;
  const updatedRules = [];
  const deletedRuleIds = [];
  let newRule = null;

  for (const rule of rules) {
    const originalRanges = parseRuleDateRanges(rule);
    if (!originalRanges.length) continue; // legacy catch-all season — never carved nor deleted

    const isTarget = targetRuleId != null && Number(rule.id) === targetRuleId;
    let ranges = originalRanges.flatMap(carveRange);
    if (isTarget) {
      const seasonDefaultMin = Math.max(1, Number(rule.minNights || 1));
      const attached = { startDate: selStart, endDate: selEnd };
      if (Number(minNights) !== seasonDefaultMin) attached.minNights = Number(minNights);
      ranges.push(attached);
    }
    ranges = mergeRanges(ranges);

    if (!ranges.length) {
      deletedRuleIds.push(Number(rule.id));
      continue;
    }
    const normalized = normalizeDateRanges(ranges);
    if (!isTarget && JSON.stringify(normalized) === JSON.stringify(normalizeDateRanges(originalRanges))) {
      continue; // carve did not touch this season
    }
    const bounds = getBoundsFromDateRanges(normalized);
    updatedRules.push({ id: Number(rule.id), dateRanges: normalized, startDate: bounds.startDate, endDate: bounds.endDate });
  }

  if (target.mode === 'new') {
    const normalized = normalizeDateRanges([{ startDate: selStart, endDate: selEnd }]);
    const bounds = getBoundsFromDateRanges(normalized);
    newRule = {
      label: target.label,
      color: target.color,
      pricePerNight: Number(target.pricePerNight || 0),
      pricingMode: target.pricingMode || 'fixed',
      progressiveTiers: target.progressiveTiers || [],
      dateRanges: normalized,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      minNights: Math.max(1, Number(minNights || 1)),
    };
  }

  return { updatedRules, deletedRuleIds, newRule };
}

function createPropertiesModel(database) {
  const propertyCols = (() => {
    try { return new Set(database.prepare('PRAGMA table_info(properties)').all().map((c) => c.name)); }
    catch { return new Set(); }
  })();
  // specs/emails/guest-email-texts-made-simple.md rule 30 — a name that starts with its own article
  // (« La Bergerie », « Le Fournil », « Les Pins », « L'Oustal ») sets that article, confirmed, whatever
  // the form sent; the property page and the start assistant agree (2026-10-27 spec review).
  function applyOwnArticle(id, name) {
    if (!propertyCols.has('nameArticleConfirmed')) return;
    const own = propertyArticle.derive(name);
    if (!own.certain) return;
    database.prepare('UPDATE properties SET nameArticle = ?, nameArticleConfirmed = 1 WHERE id = ?').run(own.article, Number(id));
  }

  function writeEmailFacts(id, payload = {}) {
    // specs/settings/settings-input-guards.md rules 23-24 — the pool mode is mapped to the two stored bounds.
    const body = { ...payload, ...resolvePoolSeason(payload) };
    for (const { key, coerce } of EMAIL_FACT_FIELDS) {
      if (!propertyCols.has(key) || !Object.prototype.hasOwnProperty.call(body, key)) continue;
      database.prepare(`UPDATE properties SET ${key} = ? WHERE id = ?`).run(coerce(body[key]), Number(id));
    }
    // specs/emails/guest-email-texts-made-simple.md rule 6 — an article sent by a form is a confirmed one.
    if (propertyCols.has('nameArticleConfirmed') && sent(body, 'nameArticle')) {
      database.prepare('UPDATE properties SET nameArticleConfirmed = 1 WHERE id = ?').run(Number(id));
    }
    // Rule 28 — a fact the form sends is answered: its sentences come back in the emails.
    const answered = Object.keys(FACT_OF_FIELD).filter((field) => sent(body, field)).map((f) => FACT_OF_FIELD[f]);
    if (propertyCols.has('pendingFacts') && answered.length) {
      const row = database.prepare('SELECT pendingFacts FROM properties WHERE id = ?').get(Number(id));
      if (row && row.pendingFacts) {
        database.prepare('UPDATE properties SET pendingFacts = ? WHERE id = ?').run(withoutPending(row.pendingFacts, answered), Number(id));
      }
    }
  }

  function findPricingRuleOverlap(propertyId, dateRanges, excludeRuleId = null) {
    if (!dateRanges.length) return null;
    let sql = 'SELECT id, label, startDate, endDate, dateRanges FROM pricing_rules WHERE propertyId = ?';
    const params = [propertyId];
    if (excludeRuleId) {
      sql += ' AND id != ?';
      params.push(excludeRuleId);
    }
    sql += ' ORDER BY startDate';
    const rules = database.prepare(sql).all(...params);

    for (const rule of rules) {
      const existingRanges = parseRuleDateRanges(rule);
      for (const incomingRange of dateRanges) {
        const conflictingRange = existingRanges.find((existingRange) => (
          incomingRange.startDate <= existingRange.endDate && incomingRange.endDate >= existingRange.startDate
        ));
        if (conflictingRange) {
          return { id: rule.id, label: rule.label, startDate: conflictingRange.startDate, endDate: conflictingRange.endDate };
        }
      }
    }
    return null;
  }

  const model = {
    findPricingRuleOverlap,

    list() {
      return database.prepare(`SELECT * FROM properties ${PROPERTY_ORDER_SQL}`).all();
    },

    // specs/hosting/control-plane-plans-and-access.md rule 13 — the rental units the plan quota counts.
    count() {
      return database.prepare('SELECT COUNT(*) AS n FROM properties').get().n;
    },

    // J-7 hooks (specs/settings/settings-rationalization.md rule 17c) — edited from the J-7 template dialog,
    // one FR / EN pair per property. Written through writeEmailFacts so no other column moves.
    listEmailHooks() {
      if (!propertyCols.has('emailHook')) return [];
      return database.prepare(`
        SELECT id AS propertyId, name, COALESCE(emailHook, '') AS emailHook, COALESCE(emailHookEn, '') AS emailHookEn
          FROM properties ${PROPERTY_ORDER_SQL}
      `).all();
    },

    saveEmailHooks(hooks) {
      if (!Array.isArray(hooks)) return { error: 'La liste des accroches est invalide.', status: 400 };
      const known = new Set(database.prepare('SELECT id FROM properties').all().map((r) => r.id));
      for (const h of hooks) {
        if (!h || !known.has(Number(h.propertyId))) return { error: 'Logement inconnu.', status: 400 };
        for (const key of ['emailHook', 'emailHookEn']) {
          if (h[key] != null && typeof h[key] !== 'string') return { error: 'Texte attendu.', status: 400 };
          if (h[key] != null && h[key].length > EMAIL_HOOK_MAX_LENGTH) {
            return { error: `Une accroche ne dépasse pas ${EMAIL_HOOK_MAX_LENGTH} caractères.`, status: 400 };
          }
        }
      }
      database.transaction(() => {
        for (const h of hooks) {
          const body = {};
          if (h.emailHook !== undefined) body.emailHook = h.emailHook;
          if (h.emailHookEn !== undefined) body.emailHookEn = h.emailHookEn;
          writeEmailFacts(h.propertyId, body);
        }
      })();
      return { data: this.listEmailHooks() };
    },

    getPlatformColors() {
      const customRows = database.prepare(`
        SELECT platformKey, platformColor
        FROM ical_sources
        WHERE isActive = 1
          AND platformKey IS NOT NULL
          AND trim(platformKey) != ''
          AND platformColor IS NOT NULL
          AND trim(platformColor) != ''
        ORDER BY updatedAt DESC, id DESC
      `).all();

      const customColors = {};
      customRows.forEach((row) => {
        const key = normalizePlatformKey(row.platformKey);
        // A per-source colour that is only a built-in default (the pre-2026-10-28 palette included) is not
        // a choice: it must not mask the current palette.
        if (!key || customColors[key] || isBuiltinColor(key, row.platformColor)) return;
        customColors[key] = row.platformColor;
      });

      // specs/platforms/platforms-and-ical-rework.md §3 rule 6 — the GLOBAL `platforms.color` overrides are
      // authoritative for the calendar; overlay them on top of any legacy per-source colour so the
      // new palette wins. Built-in defaults stay in `knownColors` (the client merges both).
      Object.assign(customColors, platformsModel.create(database).colorMap());

      // specs/platforms/platform-settings-relay-and-review.md rule 12 — the one name each platform reads as, so a
      // chip says « Gîtes de France » like the server's own labels, never the stored key.
      const displayNames = {};
      for (const p of platformsModel.create(database).listAll()) {
        const label = platformDisplay(p.name);
        if (label) displayNames[p.name] = label;
      }

      // specs/planning/calendar-property-parity.md rule 5 — the text colour each bar carries, so the client
      // never does contrast math.
      const textColors = {};
      for (const [slug, color] of Object.entries({ ...KNOWN_PLATFORM_COLORS, ...customColors })) {
        if (/^#[0-9a-f]{6}$/i.test(color)) textColors[slug] = textColorFor(color);
      }

      return { knownColors: KNOWN_PLATFORM_COLORS, customColors, displayNames, textColors };
    },

    getByIdWithDetails(id) {
      const property = database.prepare('SELECT * FROM properties WHERE id = ?').get(id);
      if (!property) return null;
      property.poolSeasonMode = poolSeasonModeOf(property.poolSeasonStart, property.poolSeasonEnd);

      if (typeof database.ensureDefaultTimedOptionsForProperty === 'function') {
        database.ensureDefaultTimedOptionsForProperty(Number(id));
      }
      // specs/pricing/tariff-recipes.md §3.4 rules 25bis-25ter — the closures applicable to this
      // property (its own + the global ones), and, per season, the date ranges MINUS those closures.
      // The stored ranges keep their full span: a closure that moves simply re-reveals the days.
      // Computed here rather than in the client so the page renders without doing date maths.
      let closureRanges = [];
      try {
        closureRanges = database.prepare(`
          SELECT startDate, endDate, label FROM establishment_closures
          WHERE propertyId IS NULL OR propertyId = ?
          ORDER BY startDate
        `).all(Number(id));
      } catch (_) { closureRanges = []; } // table absent in minimal test schemas
      property.closureRanges = closureRanges;

      property.pricingRules = database.prepare('SELECT * FROM pricing_rules WHERE propertyId = ? ORDER BY startDate').all(id)
        .map((rule) => {
          let tiers = [];
          try {
            tiers = JSON.parse(rule.progressiveTiers || '[]');
          } catch {
            tiers = [];
          }
          const dateRanges = parseRuleDateRanges(rule);
          return {
            ...rule,
            pricingMode: rule.pricingMode || 'fixed',
            color: rule.color || '#1976d2',
            dateRanges,
            // Display-only view; never persisted, never used for pricing.
            dateRangesVisible: subtractClosuresFromRanges(dateRanges, closureRanges),
            progressiveTiers: Array.isArray(tiers) ? tiers : [],
          };
        })
        // Ordered by the earliest date the season actually covers — the stored `startDate` can lag
        // behind a multi-range season, and a season fully hidden by a closure must not jump the queue.
        .sort((a, b) => {
          const first = (rule) => (rule.dateRanges.length
            ? rule.dateRanges.map((r) => r.startDate).sort()[0]
            : '9999-12-31');
          return first(a).localeCompare(first(b)) || String(a.label || '').localeCompare(String(b.label || ''), 'fr');
        });
      // specs/pricing/tariff-recipes.md §3.9 rule 53bis — what this property's RATE already covers:
      // the options marked « comprise » by default, and any option whose first N units are included
      // (the direct welcome pack's breakfasts). Surfaced so the tariff page can state the deal in
      // one place instead of leaving it implicit across three screens.
      try {
        property.rateInclusions = database.prepare(`
          SELECT o.id AS optionId, o.title, o.priceType,
                 ${pricedByMoment(database) ? 'CASE WHEN o.momentPricing = 1 THEN o.price ELSE COALESCE(pop.price, o.price) END' : 'COALESCE(pop.price, o.price)'} AS unitPrice,
                 COALESCE(d.offered, 0) AS offered,
                 COALESCE(pop.freeUnits, 0) AS freeUnits
          FROM options o
          JOIN property_options po ON po.optionId = o.id AND po.propertyId = ?
          LEFT JOIN property_option_defaults d ON d.optionId = o.id AND d.propertyId = ?
          LEFT JOIN property_option_prices pop ON pop.optionId = o.id AND pop.propertyId = ?
          WHERE o.archivedAt IS NULL AND COALESCE(o.displayToClient, 1) != 0
            AND (COALESCE(d.offered, 0) = 1 OR COALESCE(pop.freeUnits, 0) > 0)
          ORDER BY o.title COLLATE NOCASE
        `).all(Number(id), Number(id), Number(id));
      } catch (_) { property.rateInclusions = []; }
      // specs/plugins/plugins-phase-3b-neat.md rule 21 — while no plugin offers the insurance, the property
      // shows it nowhere, « comprise » included.
      const { dropInsurance } = require('../../reservations/utils/insuranceOffer');
      property.rateInclusions = dropInsurance(database, property.rateInclusions);

      property.documents = database.prepare('SELECT * FROM documents WHERE propertyId = ?').all(id).map(publicDocument);
      property.optionIds = dropInsurance(database, database.prepare('SELECT optionId FROM property_options WHERE propertyId = ?').all(id))
        .map((r) => r.optionId);
      // Options applicable to this property, each carrying its EFFECTIVE price for THIS property (the
      // per-property override when set, else the base price — specs/options/per-property-option-prices.md). The
      // reservation fiche consumes `property.options` so the option unit price it displays matches what
      // the pricing engine computes for this property (previously it fell back to the base price).
      // Defensive: minimal schemas (some unit-test DBs) have no `options` table → degrade to [].
      try {
        property.options = optionsModel.buildModel(database).listForProperty(id);
      } catch (_) {
        property.options = [];
      }
      // Render-ready grouping for the reservation fiche (specs/options/option-categories.md §3 rules 3-4,
      // 14): ungrouped options first, then the categories in display order. Internal-only options
      // are dropped BEFORE grouping so an all-internal category yields no section at all. The flat
      // `property.options` above stays untouched — the pricing engine and the SAS consume it.
      property.optionGroups = groupOptionsByCategory(property.options.filter(isClientVisibleOption));
      property.icalSources = database.prepare(`
        SELECT id, propertyId, name, url, platformKey, platformLabel, platformColor, isActive,
          collectsTouristTax, touristTaxRemittedByPlatform,
          lastSyncAt, lastSyncStatus, lastSyncMessage, lastImportedCount, createdAt, updatedAt
        FROM ical_sources
        WHERE propertyId = ?
        ORDER BY name COLLATE NOCASE, id DESC
      `).all(id);

      // The resources this property can sell, priced for it. The reservation fiche has always read
      // `propDetails.resources` to fill its « Ressources » block, but this payload never carried the
      // key — so on a blank « Nouveau devis » the block simply never appeared, and only re-picking the
      // Logement (which hits the availability endpoint) revealed it
      // (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §1 defect 2 / §3.2 rule 8).
      // Availability (« déjà réservée », remaining quantity) still comes from the dedicated endpoint
      // once both stay dates are known; this is the catalogue, not the occupancy.
      try {
        // Without the plugin, nothing sold by the hour (specs/plugins/plugins-phase-3c-hourly-resources.md rule 18).
        property.resources = require('../utils/resourceOffer').hideUnoffered(resourcesModel.create(database).list(Number(id)));
      } catch (_) { property.resources = []; } // resources tables absent in minimal test schemas
      return property;
    },

    /**
     * Strictly READ-ONLY property detail for the PUBLIC API. Unlike getByIdWithDetails it must
     * never write: no ensureDefaultTimedOptionsForProperty seeding, no side effects. Returns only
     * the property row + the nightly prices the public "from €X" teaser needs — nothing else is
     * exposed publicly, so documents/icalSources/optionIds are deliberately omitted.
     */
    getByIdPublicReadOnly(id) {
      const property = database.prepare('SELECT * FROM properties WHERE id = ?').get(Number(id));
      if (!property) return null;
      property.pricingRules = database
        .prepare('SELECT pricePerNight FROM pricing_rules WHERE propertyId = ?')
        .all(Number(id));
      return property;
    },

    /**
     * Every pricing rule of a property, in the order the pricing engine reads them (first match wins).
     * READ-ONLY — used by the public availability calendar (specs/site/booking-drawer-friction.md rule 10).
     */
    listPricingRules(id) {
      return database
        .prepare('SELECT * FROM pricing_rules WHERE propertyId = ? ORDER BY startDate')
        .all(Number(id));
    },

    async create(body = {}, photoFile = null) {
      const photo = photoFile ? await saveOptimizedPhoto(photoFile) : '';
      const result = database.prepare(`
        INSERT INTO properties (name, nameArticle, photo, maxGuests, maxBabies, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, welcomePackCost, singleBeds, doubleBeds, depositPercent, depositDueDays, balanceDaysBefore, cancelAfterBalanceDueDays, defaultCheckIn, defaultCheckOut, latestCheckIn, cleaningHours, defaultCautionAmount, touristTaxPerDayPerPerson, touristTaxMode, touristTaxPercentage, touristTaxDepartmentPercentage, touristTaxFixedAmount, depositEnabled, sortOrder)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sortOrder) + 1, 0) FROM properties))
      `).run(
        propertyName(body.name),
        normalizeNameArticle(sent(body, 'nameArticle') ? body.nameArticle : propertyArticle.derive(body.name).article),
        photo,
        body.maxGuests || 2,
        body.maxBabies || 0,
        Number(body.basePriceIncludedGuests ?? 0),
        Number(body.extraGuestPrice ?? 0),
        normalizeExtraGuestUnit(body.extraGuestPriceUnit),
        Math.max(0, Number(body.welcomePackCost ?? 0) || 0),
        body.singleBeds ?? 0,
        body.doubleBeds ?? 0,
        body.depositPercent || 30,
        // specs/payments/payment-schedule-and-cancellation.md §3.1-§3.3 — acompte due N days after BOOKING,
        // solde 30 days before arrival, cancellation 7 days after the solde deadline.
        depositDueDaysOf(body),
        balanceDaysBeforeOf(body),
        cancelAfterBalanceDueDaysOf(body),
        body.defaultCheckIn || '15:00',
        body.defaultCheckOut || '10:00',
        latestCheckInOf(body, body, null),
        body.cleaningHours || 3,
        // A deposit nobody typed is no deposit (specs/emails/guest-email-texts-made-simple.md rule 28).
        body.defaultCautionAmount ?? 0,
        body.touristTaxPerDayPerPerson ?? 0,
        body.touristTaxMode || 'per_day_per_person',
        body.touristTaxPercentage ?? 0,
        body.touristTaxDepartmentPercentage ?? 0,
        body.touristTaxFixedAmount ?? 0,
        toBit(body.depositEnabled),
      );

      const propertyId = result.lastInsertRowid;
      const currentYear = new Date().getFullYear();
      database.prepare(`
        INSERT INTO pricing_rules (propertyId, label, pricePerNight, pricingMode, progressiveTiers, dateRanges, color, startDate, endDate, minNights)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        propertyId,
        'Tarif annuel',
        // The start assistant names its price (specs/plugins/plugins-phase-p-productisation.md rule 21).
        body.pricePerNight != null && body.pricePerNight !== '' && Number(body.pricePerNight) >= 0 ? Number(body.pricePerNight) : 100,
        'fixed',
        '[]',
        JSON.stringify([{ startDate: `${currentYear}-01-01`, endDate: `${currentYear}-12-31` }]),
        '#1976d2',
        `${currentYear}-01-01`,
        `${currentYear}-12-31`,
        1,
      );

      if (typeof database.ensureDefaultTimedOptionsForProperty === 'function') {
        database.ensureDefaultTimedOptionsForProperty(Number(propertyId));
      }

      writeEmailFacts(propertyId, body);
      applyOwnArticle(propertyId, body.name);

      return { id: propertyId };
    },

    async update(id, sentBody = {}, photoFile = null) {
      const existing = database.prepare('SELECT * FROM properties WHERE id = ?').get(id);
      // specs/settings/settings-input-guards.md rule 61 (audit R25-DB-1 sweep) — a column the save does not send is written as the
      // stored value sent back: an absent `depositEnabled` used to switch the acompte off, an absent name to blank it.
      const body = { ...(existing || {}), ...Object.fromEntries(Object.entries(sentBody).filter(([, value]) => value !== undefined)) };
      const newPhoto = photoFile ? await saveOptimizedPhoto(photoFile) : '';
      const photo = newPhoto || (existing ? existing.photo : '');

      database.prepare(`
        UPDATE properties SET name=?, nameArticle=?, photo=?, maxGuests=?, maxBabies=?, basePriceIncludedGuests=?, extraGuestPrice=?, extraGuestPriceUnit=?, welcomePackCost=?, singleBeds=?, doubleBeds=?, depositPercent=?, depositDueDays=?, balanceDaysBefore=?, cancelAfterBalanceDueDays=?, defaultCheckIn=?, defaultCheckOut=?, latestCheckIn=?, cleaningHours=?, defaultCautionAmount=?, touristTaxPerDayPerPerson=?, touristTaxMode=?, touristTaxPercentage=?, touristTaxDepartmentPercentage=?, touristTaxFixedAmount=?, depositEnabled=?, updatedAt=datetime('now')
        WHERE id=?
      `).run(
        propertyName(body.name),
        // specs/emails/guest-email-texts-made-simple.md rule 30 (2026-10-18) — a form that does not send the
        // article keeps the stored one, and does not confirm it.
        normalizeNameArticle(sent(sentBody, 'nameArticle') ? sentBody.nameArticle : existing?.nameArticle),
        photo,
        body.maxGuests || 2,
        body.maxBabies || 0,
        Number(body.basePriceIncludedGuests ?? 0),
        Number(body.extraGuestPrice ?? 0),
        // An older client form that doesn't send the field keeps the stored value (never resets).
        body.extraGuestPriceUnit === undefined
          ? normalizeExtraGuestUnit(existing?.extraGuestPriceUnit)
          : normalizeExtraGuestUnit(body.extraGuestPriceUnit),
        body.welcomePackCost === undefined
          ? Math.max(0, Number(existing?.welcomePackCost ?? 0) || 0)
          : Math.max(0, Number(body.welcomePackCost ?? 0) || 0),
        body.singleBeds ?? 0,
        body.doubleBeds ?? 0,
        body.depositPercent || 30,
        depositDueDaysOf(body, existing?.depositDueDays),
        balanceDaysBeforeOf(body, existing?.balanceDaysBefore),
        cancelAfterBalanceDueDaysOf(body, existing?.cancelAfterBalanceDueDays),
        body.defaultCheckIn || '15:00',
        body.defaultCheckOut || '10:00',
        latestCheckInOf(body, sentBody, existing),
        body.cleaningHours || 3,
        // Rule 28 (2026-10-18) — an absent or empty deposit keeps the stored amount: it never resets.
        sent(body, 'defaultCautionAmount') ? Number(String(body.defaultCautionAmount).replace(',', '.')) : Number(existing?.defaultCautionAmount ?? 0),
        body.touristTaxPerDayPerPerson ?? 0,
        body.touristTaxMode || 'per_day_per_person',
        body.touristTaxPercentage ?? 0,
        body.touristTaxDepartmentPercentage ?? 0,
        body.touristTaxFixedAmount ?? 0,
        toBit(body.depositEnabled),
        id,
      );

      writeEmailFacts(id, sentBody);
      applyOwnArticle(id, sentBody.name);
      // specs/payments/deposit-blocks-the-dates.md rule 20 — « Solde dû … jours avant » decides which open devis owe one payment:
      // their columns follow at once, and an acompte link they no longer ask for is withdrawn.
      require('../../devis/models/devisModel').buildModel(database).restoreSinglePayments({ propertyId: id });

      if (newPhoto && existing && existing.photo && existing.photo !== newPhoto) {
        removeUploadedFile(existing.photo);
      }

      return { ok: true };
    },

    // THE delete guard for a property (utils/deletionGuard): the delete cascades every stay and devis.
    deletionBlocker(id) {
      const ids = idsOfOwner(database, 'propertyId', id);
      if (carriesMoney(database, ids)) return PROPERTY_MONEY_MESSAGE;
      // specs/reservations/domain-privatization.md edge case — a property another fiche holds (a privatization's) is not deletable either.
      const [held] = heldStays({ propertyId: id, ...EVER });
      if (held) return `Ce logement est bloqué par une réservation (${held.label}) : l’annuler ou la déplacer avant de le supprimer.`;
      return cautionBlocker(database, ids, 'property') || bookingMoneyBlocker(database, 'propertyId', id) || historyBlocker(database, ids, 'property');
    },

    // The delete the controller runs after its provider awaits: judged again, in the same transaction.
    removeGuarded(id) {
      return database.transaction(() => {
        const blocker = this.deletionBlocker(id);
        if (blocker) return { blocker };
        return this.remove(id);
      })();
    },

    rowIdsToDelete(id) {
      return withConvertedDevis(database, idsOfOwner(database, 'propertyId', id));
    },

    remove(id) {
      const existing = database.prepare('SELECT photo FROM properties WHERE id = ?').get(id);
      if (!existing) return { ok: true };

      const affectedClientIds = database
        .prepare('SELECT DISTINCT clientId FROM reservations WHERE propertyId = ?')
        .all(id)
        .map((r) => r.clientId);

      const documentFiles = database.prepare('SELECT filePath FROM documents WHERE propertyId = ?').all(id);
      database.transaction(() => {
        // Cascades to reservations + children, pricing_rules, documents, property_options,
        // ical_sources, ical_import_events, calendar_notes.
        database.prepare('DELETE FROM properties WHERE id = ?').run(id);

        if (affectedClientIds.length > 0) {
          orphanClientsModel.deleteOrphans(database, affectedClientIds);
        }
      })();

      if (existing.photo) removeUploadedFile(existing.photo);
      documentFiles.forEach((d) => removeDocumentFile(d.filePath));
      return { ok: true };
    },

    // « Prix plateformes » grid for the property tarif page (specs/platforms/platform-price-from-commission.md,
    // widened by specs/pricing/tariff-recipes.md §3.6 rules 31-34). Returns EVERY channel — the direct
    // row first (its displayed price covers the welcome pack after the Lodgify fee), then the
    // commissioned platforms — with, per tariff season, the whole-euro price to configure on that
    // channel plus the per-night extra-guest price. Net pivots per rule 34bis:
    // COALESCE(netTargetPerNight, pricePerNight) and
    // COALESCE(extraGuestNetTarget, rule.extraGuestPrice, property.extraGuestPrice) — legacy rows have
    // every net column NULL, so the grid keeps meaning "gross up the season price".
    platformPrices(propertyId) {
      const property = database.prepare(
        'SELECT welcomePackCost, extraGuestPrice, extraGuestPriceUnit, platformCleaningFees FROM properties WHERE id = ?'
      ).get(Number(propertyId)) || {};
      const welcomePackCost = Math.max(0, Number(property.welcomePackCost || 0));
      let storedCleaningFees = [];
      try { storedCleaningFees = JSON.parse(property.platformCleaningFees || '[]'); } catch { storedCleaningFees = []; }
      const cleaningFeeByName = new Map((Array.isArray(storedCleaningFees) ? storedCleaningFees : [])
        .map((f) => [String(f.platform || '').trim().toLowerCase(), f]));

      const provider = settingsProvider.create(database);
      const rows = database.prepare(`
        SELECT id, name
        FROM platforms
        ORDER BY name COLLATE NOCASE ASC
      `).all().map((p) => ({
        id: p.id,
        name: p.name,
        commissionPercent: Number(provider.for('platformPrice', { platform: p.name }).commissionRate) || 0,
        isDirect: String(p.name || '').toLowerCase() === 'direct',
      }));
      // Direct row first (synthesized at 0 % when no `Direct` platform row exists yet).
      const directRow = rows.find((p) => p.isDirect)
        || { id: 'direct', name: 'Direct', commissionPercent: 0, isDirect: true };
      // The other OWN channels — the platforms counted as a direct sale — are the Direct row: its
      // caption names them (specs/plugins/plugins-phase-p-productisation.md rule 19), and its commission IS
      // their engine fee. Listing them again underneath would ask the operator to configure the same
      // channel twice, with two rates that must never disagree. Hidden from this grid only: the
      // platform row itself still carries reservations and their commissions.
      const directVia = rows.filter((p) => !p.isDirect && isDirectChannel(p.name)).map((p) => formatPlatformName(p.name) || p.name);
      const platforms = [{ ...directRow, directVia }, ...rows.filter((p) => !p.isDirect && !isDirectChannel(p.name))].map((p) => {
        // specs/pricing/tariff-recipe-platform-cleaning-fee.md rules 8–9 — grossed up with the commission read
        // NOW, so editing a platform's commission moves the fee without re-applying the recipe. The
        // direct ménage is a GuestFlow option, never a channel fee.
        const fee = p.isDirect ? null : cleaningFeeByName.get(String(p.name || '').trim().toLowerCase());
        return {
          ...p,
          cleaningFee: fee ? grossFromNet(fee.net, p.commissionPercent) : null,
          cleaningFeeDetail: fee ? { cleaningNet: fee.cleaningNet, choresNet: fee.choresNet, net: fee.net } : null,
        };
      });

      const seasons = database.prepare(
        'SELECT id, label, pricePerNight, netTargetPerNight, extraGuestPrice, extraGuestNetTarget, extraGuestTiers FROM pricing_rules WHERE propertyId = ? ORDER BY startDate, id',
      ).all(Number(propertyId)).map((s) => {
        const netPerNight = s.netTargetPerNight != null ? Number(s.netTargetPerNight) : (Number(s.pricePerNight) || 0);
        const extraGuestNet = s.extraGuestNetTarget != null
          ? Number(s.extraGuestNetTarget)
          : (s.extraGuestPrice != null ? Number(s.extraGuestPrice) : Number(property.extraGuestPrice || 0));
        // A tiered supplement grosses up tier by tier: each band is its own net pivot, so a channel
        // sees « 17 € puis 9 € » rather than one price no night actually costs. The pivot is the
        // band's NET (`netPrice`, merged in by the recipe apply); a band without one uses its
        // displayed price as its own net — never the other way round, or every channel is grossed
        // up from a price that already contains the direct margin.
        const storedTiers = normalizeExtraGuestTiers(parseTiersColumn(s.extraGuestTiers));
        const byPlatform = {};
        const extraGuestByPlatform = {};
        const extraGuestTiersByPlatform = storedTiers ? {} : null;
        for (const p of platforms) {
          // The welcome pack is per stay, not per guest: it loads the nightly price of the direct
          // channel only, never the extra-guest column.
          byPlatform[p.id] = grossFromNet(netPerNight, p.commissionPercent, { fixedCost: p.isDirect ? welcomePackCost : 0 });
          extraGuestByPlatform[p.id] = grossFromNet(extraGuestNet, p.commissionPercent);
          if (storedTiers) {
            extraGuestTiersByPlatform[p.id] = storedTiers.map((t) => ({
              fromNight: t.fromNight,
              price: grossFromNet(t.netPrice ?? t.price, p.commissionPercent),
            }));
          }
        }
        return {
          ruleId: s.id,
          label: s.label,
          netPerNight,
          extraGuestNet,
          extraGuestPriceUnit: property.extraGuestPriceUnit === 'per_night' ? 'per_night' : 'per_stay',
          byPlatform,
          extraGuestByPlatform,
          extraGuestTiersByPlatform,
        };
      });

      return { platforms, seasons };
    },

    pricingRuleRow(propertyId, ruleId) {
      return database.prepare('SELECT * FROM pricing_rules WHERE id = ? AND propertyId = ?').get(ruleId, propertyId) || null;
    },

    addPricingRule(propertyId, body = {}) {
      if (!database.prepare('SELECT 1 FROM properties WHERE id = ?').get(propertyId)) return { error: 'Logement introuvable.', status: 404 };
      const { label, pricePerNight, pricingMode, progressiveTiers, dateRanges, color, startDate, endDate, minNights } = body;
      const normalizedDateRanges = stripRangeMinEqualToDefault(normalizeDateRanges(dateRanges, startDate, endDate), minNights);
      const datesError = rangesWindowMessage(normalizedDateRanges);
      if (datesError) return { error: datesError, status: 400 };
      const normalizedProgressiveTiers = pricingMode === 'progressive'
        ? normalizeProgressiveTiers(Number(pricePerNight || 0), progressiveTiers)
        : [];
      const conflictingRule = findPricingRuleOverlap(propertyId, normalizedDateRanges);
      if (conflictingRule) {
        return {
          error: `Chevauchement avec la saison "${conflictingRule.label}" (${formatDateNumeric(conflictingRule.startDate)} au ${formatDateNumeric(conflictingRule.endDate)}).`,
          status: 400,
          conflictingRule,
        };
      }
      const bounds = getBoundsFromDateRanges(normalizedDateRanges);
      const result = database.prepare(`
        INSERT INTO pricing_rules (propertyId, label, pricePerNight, pricingMode, progressiveTiers, dateRanges, color, startDate, endDate, minNights,
          seasonKey, seasonRank, netTargetPerNight, extraGuestPrice, extraGuestNetTarget, maxNights, changeoverArrival, changeoverDeparture,
          extraGuestTiers)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        propertyId,
        seasonLabel(body, label),
        Number(pricePerNight || 0),
        pricingMode || 'fixed',
        JSON.stringify(normalizedProgressiveTiers),
        JSON.stringify(normalizedDateRanges),
        color || '#1976d2',
        bounds.startDate,
        bounds.endDate,
        minNights || 1,
        // Recipe columns (specs/pricing/tariff-recipes.md §5) — all NULL by default: an untagged season is
        // manual, never touched by a recipe apply; NULL net targets keep the platform grid on pricePerNight.
        body.seasonKey ? String(body.seasonKey) : null,
        Number.isFinite(Number(body.seasonRank)) && body.seasonRank != null && body.seasonRank !== '' ? Math.floor(Number(body.seasonRank)) : null,
        normalizeOptionalMoney(body.netTargetPerNight),
        normalizeOptionalMoney(body.extraGuestPrice),
        normalizeOptionalMoney(body.extraGuestNetTarget),
        normalizeMaxNights(body.maxNights),
        normalizeChangeoverDay(body.changeoverArrival),
        normalizeChangeoverDay(body.changeoverDeparture),
        serializeTiers(body.extraGuestTiers),
      );
      return { data: { id: result.lastInsertRowid } };
    },

    updatePricingRule(propertyId, ruleId, body = {}) {
      const { label, pricePerNight, pricingMode, progressiveTiers, dateRanges, color, startDate, endDate, minNights } = body;
      const normalizedDateRanges = stripRangeMinEqualToDefault(normalizeDateRanges(dateRanges, startDate, endDate), minNights);
      // specs/tech/reservations-backend-mvc.md rule 13 (reading of 2026-11-02) — a range kept as stored is not re-judged.
      const storedRule = database.prepare('SELECT startDate, endDate, dateRanges FROM pricing_rules WHERE id = ? AND propertyId = ?').get(ruleId, propertyId);
      const datesError = rangesWindowMessage(normalizedDateRanges, { stored: storedRule ? parseRuleDateRanges(storedRule) : [] });
      if (datesError) return { error: datesError, status: 400 };
      const normalizedProgressiveTiers = pricingMode === 'progressive'
        ? normalizeProgressiveTiers(Number(pricePerNight || 0), progressiveTiers)
        : [];
      const conflictingRule = findPricingRuleOverlap(propertyId, normalizedDateRanges, ruleId);
      if (conflictingRule) {
        return {
          error: `Chevauchement avec la saison "${conflictingRule.label}" (${formatDateNumeric(conflictingRule.startDate)} au ${formatDateNumeric(conflictingRule.endDate)}).`,
          status: 400,
          conflictingRule,
        };
      }
      // The recipe columns keep their stored value when the caller doesn't send them (the season
      // dialog edits a subset; a recipe apply always sends the full set).
      const existing = database.prepare('SELECT seasonKey, seasonRank, netTargetPerNight, extraGuestPrice, extraGuestNetTarget, maxNights, changeoverArrival, changeoverDeparture, extraGuestTiers FROM pricing_rules WHERE id = ? AND propertyId = ?').get(ruleId, propertyId) || {};
      const keepOr = (key, normalizer) => (body[key] === undefined ? (existing[key] ?? null) : normalizer(body[key]));
      const bounds = getBoundsFromDateRanges(normalizedDateRanges);
      database.prepare(`
        UPDATE pricing_rules SET label=?, pricePerNight=?, pricingMode=?, progressiveTiers=?, dateRanges=?, color=?, startDate=?, endDate=?, minNights=?,
          seasonKey=?, seasonRank=?, netTargetPerNight=?, extraGuestPrice=?, extraGuestNetTarget=?, maxNights=?, changeoverArrival=?, changeoverDeparture=?,
          extraGuestTiers=?
        WHERE id=? AND propertyId=?
      `).run(
        seasonLabel(body, label),
        Number(pricePerNight || 0),
        pricingMode || 'fixed',
        JSON.stringify(normalizedProgressiveTiers),
        JSON.stringify(normalizedDateRanges),
        color || '#1976d2',
        bounds.startDate,
        bounds.endDate,
        minNights || 1,
        keepOr('seasonKey', (v) => (v ? String(v) : null)),
        keepOr('seasonRank', (v) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.floor(Number(v)) : null)),
        keepOr('netTargetPerNight', normalizeOptionalMoney),
        keepOr('extraGuestPrice', normalizeOptionalMoney),
        keepOr('extraGuestNetTarget', normalizeOptionalMoney),
        keepOr('maxNights', normalizeMaxNights),
        keepOr('changeoverArrival', normalizeChangeoverDay),
        keepOr('changeoverDeparture', normalizeChangeoverDay),
        keepOr('extraGuestTiers', serializeTiers),
        ruleId,
        propertyId,
      );
      return { data: { ok: true } };
    },

    // specs/pricing/tariff-recipes.md §3.2 — the property's active recipe pointer. Written by the recipe
    // apply (and cleared by a detach); deliberately NOT part of the generic update() so a property
    // form save can never wipe it.
    setTariffRecipe(propertyId, recipeId, recipeVersion) {
      database.prepare("UPDATE properties SET tariffRecipeId = ?, tariffRecipeVersion = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(String(recipeId || ''), String(recipeVersion || ''), Number(propertyId));
      return { data: { ok: true } };
    },

    // specs/pricing/tariff-events-and-extra-guest-tiers.md §3.1 — the welcome-pack cost price is owned
    // by the RECIPE, not by the property form: it is a margin input for the channel grid, never a
    // guest-facing amount. Written only by the recipe apply, exactly like the recipe pointer.
    // Recipe-owned, like the welcome pack (specs/pricing/tariff-recipe-platform-cleaning-fee.md rules 4, 7).
    setPlatformCleaningFees(propertyId, fees) {
      database.prepare("UPDATE properties SET platformCleaningFees = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(JSON.stringify(Array.isArray(fees) ? fees : []), Number(propertyId));
      return { data: { ok: true } };
    },

    setWelcomePackCost(propertyId, cost) {
      database.prepare("UPDATE properties SET welcomePackCost = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(Math.max(0, Number(cost) || 0), Number(propertyId));
      return { data: { ok: true } };
    },

    deletePricingRule(propertyId, ruleId) {
      database.prepare('DELETE FROM pricing_rules WHERE id = ? AND propertyId = ?').run(ruleId, propertyId);
      return { data: { ok: true } };
    },

    applyPricingTo(sourcePropertyId, body = {}) {
      const targetPropertyId = Number(body.targetPropertyId);
      const replaceExisting = Boolean(body.replaceExisting);

      if (!targetPropertyId) return { error: 'Le logement cible est requis.', status: 400 };
      if (sourcePropertyId === targetPropertyId) {
        return { error: 'Le logement source et le logement cible doivent être différents.', status: 400 };
      }

      const sourceProperty = database.prepare('SELECT id, name FROM properties WHERE id = ?').get(sourcePropertyId);
      if (!sourceProperty) return { error: 'Logement source introuvable.', status: 404 };
      const targetProperty = database.prepare('SELECT id, name FROM properties WHERE id = ?').get(targetPropertyId);
      if (!targetProperty) return { error: 'Logement cible introuvable.', status: 404 };

      const sourceRules = database.prepare('SELECT * FROM pricing_rules WHERE propertyId = ? ORDER BY startDate').all(sourcePropertyId);
      if (!sourceRules.length) return { error: 'Aucune saison à appliquer pour le logement source.', status: 400 };

      const normalizedSourceRules = sourceRules.map((rule) => {
        const normalizedDateRanges = normalizeDateRanges(parseRuleDateRanges(rule), rule.startDate, rule.endDate);
        const bounds = getBoundsFromDateRanges(normalizedDateRanges);
        return {
          label: sentenceCase(rule.label || 'Standard'),
          pricePerNight: Number(rule.pricePerNight || 0),
          pricingMode: rule.pricingMode || 'fixed',
          progressiveTiers: rule.progressiveTiers || '[]',
          dateRanges: JSON.stringify(normalizedDateRanges),
          color: rule.color || '#1976d2',
          startDate: bounds.startDate,
          endDate: bounds.endDate,
          minNights: Number(rule.minNights || 1),
          normalizedDateRanges,
        };
      });

      if (!replaceExisting) {
        for (const sourceRule of normalizedSourceRules) {
          const conflict = findPricingRuleOverlap(targetPropertyId, sourceRule.normalizedDateRanges);
          if (conflict) {
            return {
              error: `Impossible d'appliquer: chevauchement avec la saison "${conflict.label}" du logement cible (${formatDateNumeric(conflict.startDate)} au ${formatDateNumeric(conflict.endDate)}).`,
              status: 409,
              code: 'PRICING_OVERLAP',
              conflictingRule: conflict,
            };
          }
        }
      }

      const insertRule = database.prepare(`
        INSERT INTO pricing_rules (propertyId, label, pricePerNight, pricingMode, progressiveTiers, dateRanges, color, startDate, endDate, minNights)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      database.transaction(() => {
        if (replaceExisting) {
          database.prepare('DELETE FROM pricing_rules WHERE propertyId = ?').run(targetPropertyId);
        }
        for (const rule of normalizedSourceRules) {
          insertRule.run(
            targetPropertyId,
            rule.label,
            rule.pricePerNight,
            rule.pricingMode,
            rule.progressiveTiers,
            rule.dateRanges,
            rule.color,
            rule.startDate,
            rule.endDate,
            rule.minNights,
          );
        }
      })();

      return { data: { ok: true, copiedRules: normalizedSourceRules.length, replaceExisting } };
    },

    // Calendar season painting (specs/pricing/pricing-min-nights-per-range.md): carve a selected period out of
    // every season and (re)attach it to a target season (existing or new) with its own minimum nights.
    // All the date-range algebra is the pure `computeDateRangeAssignment`; here we validate + persist.
    assignDateRangeToSeason(propertyId, body = {}) {
      const pid = Number(propertyId);
      const startDate = String(body.startDate || '');
      const endDate = String(body.endDate || '');
      const minNights = Math.floor(Number(body.minNights));
      const target = body.target || {};
      const ISO = /^\d{4}-\d{2}-\d{2}$/;

      // specs/tech/reservations-backend-mvc.md rule 26 (audit R42-C-L1) — a logement that does not exist is refused first,
      // never a foreign-key 500 on the new season's INSERT.
      if (!database.prepare('SELECT 1 FROM properties WHERE id = ?').get(pid)) return { error: 'Logement non trouvé', status: 404 };
      if (!ISO.test(startDate) || !ISO.test(endDate)) return { error: 'Dates invalides.', status: 400 };
      const datesError = rangesWindowMessage([{ startDate, endDate }]);
      if (datesError) return { error: datesError, status: 400 };
      if (startDate > endDate) return { error: 'La date de début doit précéder la date de fin.', status: 400 };
      if (!Number.isFinite(minNights) || minNights < 1) return { error: 'Le minimum de nuits doit être un entier ≥ 1.', status: 400 };
      if (target.mode !== 'existing' && target.mode !== 'new') return { error: 'Cible invalide.', status: 400 };

      const rules = database.prepare('SELECT * FROM pricing_rules WHERE propertyId = ? ORDER BY startDate').all(pid);

      let targetRuleId = null;
      if (target.mode === 'existing') {
        targetRuleId = Number(target.ruleId);
        if (!rules.some((r) => Number(r.id) === targetRuleId)) return { error: 'Saison cible introuvable.', status: 404 };
      }

      const plan = computeDateRangeAssignment(rules, {
        startDate, endDate, minNights, target: { ...target, ruleId: targetRuleId },
      });

      const deletedLabels = plan.deletedRuleIds
        .map((id) => rules.find((r) => Number(r.id) === id)?.label)
        .filter(Boolean);

      const updateStmt = database.prepare('UPDATE pricing_rules SET dateRanges=?, startDate=?, endDate=? WHERE id=? AND propertyId=?');
      const deleteStmt = database.prepare('DELETE FROM pricing_rules WHERE id=? AND propertyId=?');
      const insertStmt = database.prepare(`
        INSERT INTO pricing_rules (propertyId, label, pricePerNight, pricingMode, progressiveTiers, dateRanges, color, startDate, endDate, minNights)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let createdRuleId = null;
      database.transaction(() => {
        for (const u of plan.updatedRules) {
          updateStmt.run(JSON.stringify(u.dateRanges), u.startDate, u.endDate, u.id, pid);
        }
        for (const id of plan.deletedRuleIds) {
          deleteStmt.run(id, pid);
        }
        if (plan.newRule) {
          const nr = plan.newRule;
          const tiers = nr.pricingMode === 'progressive'
            ? normalizeProgressiveTiers(Number(nr.pricePerNight || 0), nr.progressiveTiers)
            : [];
          const res = insertStmt.run(
            pid,
            sentenceCase(nr.label || 'Standard'),
            Number(nr.pricePerNight || 0),
            nr.pricingMode || 'fixed',
            JSON.stringify(tiers),
            JSON.stringify(nr.dateRanges),
            nr.color || '#1976d2',
            nr.startDate,
            nr.endDate,
            Math.max(1, Number(nr.minNights || 1)),
          );
          createdRuleId = res.lastInsertRowid;
        }
      })();

      return { data: { ok: true, deletedLabels, createdRuleId } };
    },

    addDocument(propertyId, file, body = {}) {
      if (!file) return { error: 'Fichier requis', status: 400 };
      const dropUpload = () => { if (file.path) { try { require('fs').unlinkSync(file.path); } catch { /* already gone */ } } };
      // specs/tech/reservations-backend-mvc.md rule 26 (audit R41-DB-L1) — the upload is already on disk: on a logement that
      // does not exist it is removed and refused, never a foreign-key 500 leaving an orphan private file.
      if (!database.prepare('SELECT 1 FROM properties WHERE id = ?').get(propertyId)) {
        dropUpload();
        return { error: 'Logement non trouvé', status: 404 };
      }
      // specs/settings/settings-input-guards.md rule 63 (audit R42-DB-L1 / R42-INJ-L2) — the two text fields are judged before the
      // row is written, the upload removed on a refusal: a repeated or bracketed field was a 500 or a stored « A,b ».
      const fieldRefusal = documentFieldsRefusal(body);
      if (fieldRefusal) {
        dropUpload();
        return fieldRefusal;
      }
      try {
        const result = database.prepare(`
          INSERT INTO documents (propertyId, type, name, filePath) VALUES (?, ?, ?, ?)
        `).run(propertyId, body.type || 'other', sentenceCase(documentDisplayName(body.name, file.originalname)), `${PRIVATE_PREFIX}${file.filename}`);
        return { data: { id: result.lastInsertRowid, filePath: downloadUrl(propertyId, result.lastInsertRowid) } };
      } catch (err) {
        dropUpload();
        throw err;
      }
    },

    deleteDocument(propertyId, docId) {
      const row = database.prepare('SELECT filePath FROM documents WHERE id = ? AND propertyId = ?').get(docId, propertyId);
      database.prepare('DELETE FROM documents WHERE id = ? AND propertyId = ?').run(docId, propertyId);
      if (row) removeDocumentFile(row.filePath);
      return { data: { ok: true } };
    },

    getDocument(propertyId, docId) {
      return database.prepare('SELECT * FROM documents WHERE id = ? AND propertyId = ?').get(docId, propertyId);
    },

    // specs/options/welcome-pack-auto-options.md §3.1 — the property's welcome pack: the options this
    // property's rate already covers by the unit (`freeUnits > 0`, written by the tariff recipe).
    // Engine-derived options (`autoEnabled = 1`) are excluded: they are never part of a reservation's
    // manual selection. Defensive like `rateInclusions`: a minimal schema degrades to an empty pack.
    listWelcomePackOptions(propertyId) {
      const pid = Number(propertyId);
      if (!Number.isInteger(pid) || pid <= 0) return [];
      try {
        return database.prepare(`
          SELECT o.id AS optionId, o.title, o.priceType, o.autoOptionType,
                 o.showsPlanningCard, o.cardRepeat, o.planningCardTimes, o.breakfastTime,
                 ${pricedByMoment(database) ? 'CASE WHEN o.momentPricing = 1 THEN o.price ELSE COALESCE(pop.price, o.price) END' : 'COALESCE(pop.price, o.price)'} AS unitPrice,
                 COALESCE(pop.freeUnits, 0) AS freeUnits
          FROM options o
          JOIN property_options po ON po.optionId = o.id AND po.propertyId = ?
          JOIN property_option_prices pop ON pop.optionId = o.id AND pop.propertyId = ?
          WHERE o.archivedAt IS NULL
            AND COALESCE(o.displayToClient, 1) != 0
            AND COALESCE(o.autoEnabled, 0) != 1
            AND COALESCE(pop.freeUnits, 0) > 0
          ORDER BY o.title COLLATE NOCASE
        `).all(pid, pid);
      } catch (_) {
        return [];
      }
    },

    // specs/settings/settings-input-guards.md rule 62 — the property and every option of the list exist.
    optionListTargetsExist(propertyId, optionIds = []) {
      if (!positiveId(propertyId) || !database.prepare('SELECT 1 FROM properties WHERE id = ?').get(positiveId(propertyId))) return false;
      const known = database.prepare('SELECT 1 FROM options WHERE id = ?');
      return optionIds.every((id) => Boolean(known.get(positiveId(id))));
    },

    setOptions(propertyId, optionIds = []) {
      const deleteAll = database.prepare('DELETE FROM property_options WHERE propertyId = ?');
      const insert = database.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)');
      database.transaction(() => {
        deleteAll.run(propertyId);
        for (const oid of (optionIds || [])) {
          insert.run(propertyId, oid);
        }
      })();
      return { ok: true };
    },
  };

  return model;
}

const defaultModel = createPropertiesModel(db);
defaultModel.buildModel = createPropertiesModel;
// Exposed for unit tests.
defaultModel.__test = { normalizeNameArticle, VALID_NAME_ARTICLES, computeDateRangeAssignment, stripRangeMinEqualToDefault, subtractClosuresFromRanges };

module.exports = defaultModel;
