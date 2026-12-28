// Price grid of a grouped listing (specs/platforms/grouped-listing-price-grid.md): the members' live tariffs composed by `listingPriceGrid`,
// compared with the grid last typed on the platforms (`ical_listings.reportedPrices`).

const crypto = require('crypto');
const db = require('../../../database');
const settingsProvider = require('../../reservations/ports/settingsProvider');
const { computeListingPriceGrid } = require('../../pricing/utils/listingPriceGrid');
const { platformGridChannels } = require('../../catalogue/utils/platformGridChannels');
const { listPlatformIdsAndNames } = require('./catalogueCalendarReadsModel');
const { todayIso } = require('../../../shared/localDate');
const { formatDateNumeric } = require('../../../shared/dateFr');

function createIcalListingPriceGridModel(database) {
  // The price of the live cleaning option attached to the property: its own override first, as the engine bills it.
  function cleaningPriceOf(propertyId) {
    const option = database.prepare(`
      SELECT o.id, o.price FROM read_options o JOIN read_property_options po ON po.optionId = o.id AND po.propertyId = ?
      WHERE o.autoOptionType = 'cleaning' AND o.archivedAt IS NULL ORDER BY o.id LIMIT 1
    `).get(propertyId);
    if (!option) return 0;
    const override = database.prepare('SELECT price FROM read_property_option_prices WHERE propertyId = ? AND optionId = ?').get(propertyId, option.id);
    return Number(override ? override.price : option.price) || 0;
  }

  // The lead first: it names the columns of the grid.
  function membersOf(listing) {
    const rows = database.prepare(`
      SELECT p.id, p.name, p.maxGuests, p.basePriceIncludedGuests, p.extraGuestPrice, p.extraGuestPriceUnit, p.welcomePackCost, p.platformCleaningFees
      FROM ical_listing_properties m JOIN read_properties p ON p.id = m.propertyId
      WHERE m.listingId = ? ORDER BY (p.id = ?) DESC, p.name COLLATE NOCASE, p.id
    `).all(listing.id, listing.leadPropertyId);
    return rows.map((p) => ({
      name: p.name,
      maxGuests: p.maxGuests,
      includedGuests: p.basePriceIncludedGuests,
      extraGuestPrice: p.extraGuestPrice,
      extraGuestPriceUnit: p.extraGuestPriceUnit,
      welcomePackCost: p.welcomePackCost,
      cleaningFees: p.platformCleaningFees,
      cleaningPrice: cleaningPriceOf(p.id),
      seasons: database.prepare(`
        SELECT id, label, pricePerNight, pricingMode, progressiveTiers, minNights, netTargetPerNight, extraGuestPrice, extraGuestNetTarget, extraGuestTiers
        FROM read_pricing_rules WHERE propertyId = ? AND (endDate IS NULL OR endDate >= ?) ORDER BY startDate, id
      `).all(p.id, todayIso()),
    }));
  }

  function channels() {
    const provider = settingsProvider.create(database);
    return platformGridChannels(listPlatformIdsAndNames(database), (name) => provider.for('platformPrice', { platform: name }).commissionRate);
  }

  const parseReport = (json) => {
    try { return json ? JSON.parse(json) : null; } catch { return null; }
  };

  // What is stored: the grid as shown (prices by season id and channel, discounts by nights), with its date.
  const reportOf = (grid, date) => ({
    date,
    seasons: Object.fromEntries(grid.seasons.map((s) => [s.id, s.byChannel])),
    discounts: Object.fromEntries(grid.discounts.map((d) => [d.nights, d.percent])),
  });

  // Rules 9-10 — each cell and discount that differs from the stored one carries it; nothing is stored before the first report.
  function compare(grid, report) {
    if (!report) return { ...grid, reportedAt: null, changed: false, notice: null };
    let changed = false;
    const seasons = grid.seasons.map((season) => {
      const stored = report.seasons?.[season.id] || {};
      const reportedByChannel = {};
      for (const [id, price] of Object.entries(season.byChannel)) {
        if (stored[id] === price) continue;
        changed = true;
        if (stored[id] != null) reportedByChannel[id] = stored[id];
      }
      return { ...season, reportedByChannel: Object.keys(reportedByChannel).length ? reportedByChannel : null };
    });
    const discounts = grid.discounts.map((discount) => {
      const stored = report.discounts?.[discount.nights];
      if (stored === discount.percent) return { ...discount, reportedPercent: null };
      changed = true;
      return { ...discount, reportedPercent: stored ?? null };
    });
    return {
      ...grid,
      seasons,
      discounts,
      reportedAt: report.date,
      changed,
      notice: changed ? `Prix modifiés depuis le report du ${formatDateNumeric(report.date)} : à saisir sur les plateformes.` : null,
    };
  }

  const listingRow = (id) => database.prepare('SELECT id, leadPropertyId, reportedPrices FROM ical_listings WHERE id = ?').get(Number(id));

  // `stamp` names the figures shown, so a report can be refused when they moved since (rule 9: the grid AS SHOWN).
  function currentGrid(row) {
    const rows = channels();
    const grid = computeListingPriceGrid({ members: membersOf(row), channels: rows });
    if (!grid.computable) return grid;
    return {
      ...grid,
      channels: rows.map(({ id, name, commissionPercent, isDirect, directVia }) => ({ id, name, commissionPercent, isDirect, directVia })),
      stamp: crypto.createHash('sha1').update(JSON.stringify(reportOf(grid, null))).digest('hex'),
    };
  }

  return {
    // → the grid with its comparison, or null for an unknown listing.
    get(id) {
      const row = listingRow(id);
      if (!row) return null;
      const grid = currentGrid(row);
      return grid.computable ? compare(grid, parseReport(row.reportedPrices)) : grid;
    },

    // Rule 9 — stores the grid the operator saw (`stamp`); → the grid compared with it (nothing changed), null for an unknown listing,
    // `{ error }` when the figures moved since they were shown.
    markReported(id, stamp) {
      const row = listingRow(id);
      if (!row) return null;
      const grid = currentGrid(row);
      if (!grid.computable) return grid;
      if (stamp !== grid.stamp) {
        return { error: 'Les prix ont changé depuis leur affichage : grille rechargée.', code: 'LISTING_PRICES_MOVED', status: 409 };
      }
      const report = reportOf(grid, todayIso());
      database.prepare("UPDATE ical_listings SET reportedPrices = ?, updatedAt = datetime('now') WHERE id = ?").run(JSON.stringify(report), row.id);
      return compare(grid, report);
    },
  };
}

const defaultModel = createIcalListingPriceGridModel(db);
defaultModel.buildModel = createIcalListingPriceGridModel;

module.exports = defaultModel;
