/**
 * LISTING PRICE GRID — the prices to type on the platforms for a grouped listing (specs/platforms/grouped-listing-price-grid.md rules 1-8).
 *
 * Contract: `computeListingPriceGrid({ members, channels })` composes the live tariffs of the listing's properties, at full capacity and
 * cleaning included, into the nightly price of each channel per season of the lead property and one length-of-stay discount table.
 * `members[0]` is the lead; a member is `{ name, maxGuests, includedGuests, extraGuestPrice, extraGuestPriceUnit, welcomePackCost,
 * cleaningPrice, cleaningFees (the `platformCleaningFees` JSON), seasons: pricing_rules rows }`; a channel is the property grid's row
 * (`catalogue/utils/platformGridChannels.js`). → `{ computable: false, reason }` or the grid.
 *
 * Pure: no DB, no clock, no settings.
 */
const { roundMoney } = require('../../../shared/money');
const { grossFromNet } = require('./pricing/platformPrice');
const { getProgressiveExtraNightPrice, parseJsonArray } = require('./pricing/nights');
const { normalizeExtraGuestTiers } = require('../../catalogue/utils/extraGuestTiers');
const { cleaningFeesByPlatform, seasonNetPivots } = require('../../catalogue/utils/platformGridChannels');

const MAX_DISCOUNT_NIGHTS = 7;

const notComputable = (reason) => ({ computable: false, reason });

// The engine's per-night ratio (`extraGuests.js`): the billed price of the season's night k over its full price; 1 for a fixed season.
function nightRatio(season, night) {
  const full = Number(season.pricePerNight) || 0;
  if (season.pricingMode !== 'progressive' || night === 1 || full <= 0) return 1;
  return getProgressiveExtraNightPrice(season, night, full) / full;
}

// A tier table already is a degressivity: it replaces the ratio, never composes with it (`extraGuests.js`).
function tierNet(tiers, night) {
  let net = null;
  for (const tier of tiers) {
    if (tier.fromNight > night) break;
    net = tier.netPrice ?? tier.price;
  }
  return net;
}

// Rule 2 — the net of `nights` nights of one member in one season: its nights and its extra guests, cleaning not included.
function stayNet(member, season, nights) {
  const { netPerNight, extraGuestNet } = seasonNetPivots(season, member.extraGuestPrice);
  const extraGuests = Math.max(0, Number(member.maxGuests || 0) - Math.max(0, Number(member.includedGuests || 0)));
  const perNight = member.extraGuestPriceUnit === 'per_night';
  const tiers = perNight ? normalizeExtraGuestTiers(parseJsonArray(season.extraGuestTiers)) : null;
  let net = perNight ? 0 : extraGuests * extraGuestNet;
  for (let night = 1; night <= nights; night += 1) {
    const ratio = nightRatio(season, night);
    net += netPerNight * ratio;
    if (perNight) net += extraGuests * ((tiers && tierNet(tiers, night)) ?? extraGuestNet * ratio);
  }
  return net;
}

function computeListingPriceGrid({ members, channels }) {
  if (members.length < 2) return notComputable('Grille non calculée : l’annonce réunit moins de deux logements.');
  const [lead, ...others] = members;
  for (const member of members) {
    if (!member.seasons.length) return notComputable(`${member.name} n'a pas de tarif.`);
  }
  const multiSeason = others.find((member) => member.seasons.length > 1);
  if (multiSeason) return notComputable(`Grille non calculée : ${multiSeason.name} a plusieurs saisons.`);

  const welcomePack = members.reduce((sum, m) => sum + Math.max(0, Number(m.welcomePackCost || 0)), 0);
  const cleaningTotal = roundMoney(members.reduce((sum, m) => sum + Math.max(0, Number(m.cleaningPrice || 0)), 0));
  const fees = members.map((m) => cleaningFeesByPlatform(m.cleaningFees));
  // Rule 3 — the chores of every member that stores a cleaning fee on the channel; never on the direct row.
  const choresOf = (channel) => (channel.isDirect ? 0 : fees.reduce((sum, byName) => (
    sum + Number(byName.get(String(channel.name || '').trim().toLowerCase())?.choresNet || 0)), 0));
  const seasonOf = (member, leadSeason) => (member === lead ? leadSeason : member.seasons[0]);
  const netOf = (leadSeason, nights) => members.reduce(
    (sum, m) => sum + stayNet(m, seasonOf(m, leadSeason), nights) + Math.max(0, Number(m.cleaningPrice || 0)),
    0,
  );

  const baseNights = Math.min(...lead.seasons.map((s) => Math.max(1, Number(s.minNights) || 1)));
  const seasons = lead.seasons.map((season) => {
    const nightlyNet = netOf(season, baseNights) / baseNights;
    const byChannel = {};
    for (const channel of channels) {
      const net = (netOf(season, baseNights) + choresOf(channel)) / baseNights;
      byChannel[channel.id] = grossFromNet(net, channel.commissionPercent, { fixedCost: channel.isDirect ? welcomePack : 0 });
    }
    return { label: season.label, minNights: Math.max(1, Number(season.minNights) || 1), nightlyNet, byChannel };
  });

  // Rule 6 — computed on the season with the lowest nightly net, rounded down: no stay falls under its net, the other seasons land above.
  const lowest = lead.seasons[seasons.indexOf(seasons.reduce((a, b) => (b.nightlyNet < a.nightlyNet ? b : a)))];
  const reference = netOf(lowest, baseNights) / baseNights;
  const discounts = [];
  for (let nights = baseNights + 1; nights <= MAX_DISCOUNT_NIGHTS; nights += 1) {
    const saving = 1 - netOf(lowest, nights) / (nights * reference);
    discounts.push({ nights, percent: Math.max(0, Math.floor(Number((saving * 100).toFixed(9)))) });
  }

  return {
    computable: true,
    reason: null,
    guests: members.reduce((sum, m) => sum + (Number(m.maxGuests) || 0), 0),
    cleaningTotal,
    baseNights,
    seasons: seasons.map(({ label, minNights, byChannel }) => ({ label, minNights, byChannel })),
    discounts,
  };
}

module.exports = { computeListingPriceGrid };
