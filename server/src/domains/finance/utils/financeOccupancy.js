const { roundMoneyStrict, toCents } = require('../../../shared/money');
// Occupancy of the logements (specs/accounting/finance-dashboard-redesign.md §3.7 rules 24-25). Pure.
//
// Sellable nights = the nights of the period minus those covered by an establishment closure — a
// global one (propertyId NULL) or the logement's own. A closure's `endDate` is the reopening day,
// hence exclusive, like a stay's departure. Nights sold are night-based: a stay's nights are counted
// in the month they fall in, whatever its attribution date.

const DAY = 86400000;
const toTime = (iso) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (t) => new Date(t).toISOString().slice(0, 10);

function* nightsOf(from, toExclusive) {
  for (let t = toTime(from); t < toTime(toExclusive); t += DAY) yield toIso(t);
}

const addDays = (iso, n) => toIso(toTime(iso) + n * DAY);

// The closed nights of a logement, as a Set of ISO dates, over [from, to] (to inclusive).
function closedNightSet(propertyId, from, to, closures) {
  const closed = new Set();
  for (const c of closures || []) {
    if (c.propertyId != null && Number(c.propertyId) !== Number(propertyId)) continue;
    const start = c.startDate > from ? c.startDate : from;
    const endExclusive = c.endDate < addDays(to, 1) ? c.endDate : addDays(to, 1);
    for (const night of nightsOf(start, endExclusive)) closed.add(night);
  }
  return closed;
}

function sellableNights(propertyId, from, to, closures) {
  const closed = closedNightSet(propertyId, from, to, closures);
  let n = 0;
  for (const night of nightsOf(from, addDays(to, 1))) if (!closed.has(night)) n += 1;
  return n;
}

// Rule 35 — the nights of the given stays as `propertyId|YYYY-MM-DD` keys, optionally bounded to
// [from, to] (to inclusive). A Set: two stays of the same logement on the same night — an iCal
// duplicate of a platform booking, a fiche entered twice — are one night sold, never two.
function nightKeys(stays, from = null, to = null) {
  const keys = new Set();
  for (const s of stays || []) {
    if (!s || !s.startDate || !s.endDate) continue;
    const start = from && s.startDate < from ? from : s.startDate;
    const endExclusive = to && s.endDate > addDays(to, 1) ? addDays(to, 1) : s.endDate;
    for (let t = toTime(start); t < toTime(endExclusive); t += DAY) keys.add(`${s.propertyId}|${toIso(t)}`);
  }
  return keys;
}

// Distinct nights of the given stays falling in [from, to] (to inclusive) — rule 35.
function nightsSold(stays, from, to) {
  return nightKeys(stays, from, to).size;
}

/**
 * Rule 35 — the nights of a set of stays, deduplicated per logement, with their revenue basis:
 *   nights        distinct nights sold;
 *   pricedNights  distinct nights of the stays that carry an amount — the revenue-per-night
 *                 denominator, so a stay with 0 € on the books does not dilute it;
 *   unpriced      stays with 0 € on the books, and their nights that no priced stay covers.
 * `byProperty` gives the same figures per logement.
 */
function stayNights(stays) {
  const isPriced = (r) => toCents(r.totalSejour) !== 0;
  const tally = (list) => {
    const priced = list.filter(isPriced);
    const unpriced = list.filter((r) => !isPriced(r));
    const pricedKeys = nightKeys(priced);
    let unpricedNights = 0;
    for (const k of nightKeys(unpriced)) if (!pricedKeys.has(k)) unpricedNights += 1;
    return {
      nights: nightKeys(list).size,
      pricedNights: pricedKeys.size,
      unpriced: { count: unpriced.length, nights: unpricedNights },
    };
  };
  const byProperty = new Map();
  for (const id of new Set((stays || []).map((r) => r.propertyId))) {
    byProperty.set(id, tally(stays.filter((r) => r.propertyId === id)));
  }
  return { ...tally(stays || []), byProperty };
}

// Rule 23 — a logement with no sellable night has no rate (a gap on the chart), never a 0.
const rate = (sold, sellable) => (sellable > 0 ? Math.round((sold / sellable) * 10000) / 10000 : null);

/**
 * Occupancy of each logement over [from, to], plus the total.
 * `startOf(property)` is the first day the logement has data (its coverage start, rule 24): nights
 * before it are neither sold nor sellable — a month without any data is a gap, never a 0 %.
 * @returns {{ byProperty: Map<id, {sold, sellable, rate}>, sold, sellable, rate }}
 */
function occupancyOver(properties, stays, closures, from, to, { startOf } = {}) {
  const byProperty = new Map();
  let sold = 0;
  let sellable = 0;
  for (const p of properties) {
    const start = startOf ? startOf(p) : from;
    if (!start || start > to) {
      byProperty.set(p.id, { sold: 0, sellable: 0, rate: null });
      continue;
    }
    const pFrom = start > from ? start : from;
    const ownStays = stays.filter((s) => Number(s.propertyId) === Number(p.id));
    const pSold = nightsSold(ownStays, pFrom, to);
    const pSellable = sellableNights(p.id, pFrom, to, closures);
    byProperty.set(p.id, { sold: pSold, sellable: pSellable, rate: rate(pSold, pSellable) });
    sold += pSold;
    sellable += pSellable;
  }
  return { byProperty, sold, sellable, rate: rate(sold, sellable) };
}

// Revenue per night sold and RevPAR (rule 25), on the page's revenue basis.
const revenuePerNight = (revenue, nights) => (nights > 0 ? roundMoneyStrict(revenue / nights) : null);
const revPar = (revenue, sellable) => (sellable > 0 ? roundMoneyStrict(revenue / sellable) : null);

module.exports = {
  sellableNights, nightsSold, nightKeys, stayNights, occupancyOver, rate, revenuePerNight, revPar, addDays, nightsOf,
};
