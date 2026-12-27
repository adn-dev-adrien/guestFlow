/**
 * The channel rows and the net pivots of a « Prix plateformes » grid — shared by the property grid
 * (`propertiesModel.platformPrices`) and the grouped listing grid (`pricing/utils/listingPriceGrid.js`), so the two keep one logic
 * (specs/platforms/grouped-listing-price-grid.md rule 7).
 */
const { isDirectChannel, formatPlatformName } = require('./platformNameFormat');

/**
 * The direct row first (synthesized at 0 % when no `Direct` platform exists yet, with `directVia` naming the own channels folded into it),
 * then every other commissioned platform. The other own channels are the Direct row: listing them again would ask the operator to
 * configure one channel twice (specs/plugins/plugins-phase-p-productisation.md rule 19).
 * @param {{ id: number, name: string }[]} platformRows
 * @param {(name: string) => number} commissionOf the commission percent read now for a platform name
 */
function platformGridChannels(platformRows, commissionOf) {
  const rows = platformRows.map((p) => ({
    id: p.id,
    name: p.name,
    commissionPercent: Number(commissionOf(p.name)) || 0,
    isDirect: String(p.name || '').toLowerCase() === 'direct',
  }));
  const directRow = rows.find((p) => p.isDirect) || { id: 'direct', name: 'Direct', commissionPercent: 0, isDirect: true };
  const directVia = rows.filter((p) => !p.isDirect && isDirectChannel(p.name)).map((p) => formatPlatformName(p.name) || p.name);
  return [{ ...directRow, directVia }, ...rows.filter((p) => !p.isDirect && !isDirectChannel(p.name))];
}

/** `properties.platformCleaningFees` (JSON) as a map keyed by the lower-cased platform name; a malformed value is no fee. */
function cleaningFeesByPlatform(json) {
  let stored = [];
  try { stored = JSON.parse(json || '[]'); } catch { stored = []; }
  return new Map((Array.isArray(stored) ? stored : []).map((f) => [String(f.platform || '').trim().toLowerCase(), f]));
}

/**
 * Net pivots of a season (rule 34bis): COALESCE(netTargetPerNight, pricePerNight) and
 * COALESCE(extraGuestNetTarget, season extraGuestPrice, property extraGuestPrice).
 */
function seasonNetPivots(season, propertyExtraGuestPrice) {
  const netPerNight = season.netTargetPerNight != null ? Number(season.netTargetPerNight) : (Number(season.pricePerNight) || 0);
  const extraGuestNet = season.extraGuestNetTarget != null
    ? Number(season.extraGuestNetTarget)
    : (season.extraGuestPrice != null ? Number(season.extraGuestPrice) : Number(propertyExtraGuestPrice || 0));
  return { netPerNight, extraGuestNet };
}

module.exports = { platformGridChannels, cleaningFeesByPlatform, seasonNetPivots };
