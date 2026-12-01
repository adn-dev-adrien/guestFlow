/**
 * The arrivals of a day that are not a stay (specs/resources/outside-booking-fiche-page.md rules 19-21). A plugin lists them with
 * `ctx.dayArrivals`; the home's « Arrivées du jour » reads them here from every live plugin, merges them into the stays' cards and orders
 * them by time — the screen renders the list as given and knows nothing of the plugin. With every plugin off, the list is the stays' own.
 */

const registry = require('../plugins/sdk/registry');

const DEFAULT_STAY_TIME = '15:00';
const timeOf = (item) => String(item.time || item.checkInTime || DEFAULT_STAY_TIME);

// A throwing provider is logged and skipped: the home never fails because of a plugin.
function list({ date, reception = false }, logger = console) {
  const out = [];
  registry.all().forEach((r) => {
    if (!r.dayArrivals || !registry.isLive(r.id)) return;
    try {
      (r.dayArrivals({ date, reception }) || []).forEach((item) => {
        if (item && item.kind && item.cardKey) out.push({ ...item, pluginId: r.id });
      });
    } catch (err) {
      logger.error(`[dayArrivals] ${r.id} threw:`, err && err.message);
    }
  });
  return out;
}

/**
 * `stays` (cards, in the order the day list already has) with `extras` inserted by time: each extra goes before the first stay that arrives
 * later, after the stays at its own hour. The stays keep their order, so nothing moves when there is no extra.
 */
function merge(stays, extras) {
  const merged = [...stays];
  [...extras].sort((a, b) => timeOf(a).localeCompare(timeOf(b)) || String(a.cardKey).localeCompare(String(b.cardKey))).forEach((extra) => {
    const at = merged.findIndex((item) => timeOf(item) > timeOf(extra));
    if (at === -1) merged.push(extra);
    else merged.splice(at, 0, extra);
  });
  return merged;
}

module.exports = { list, merge };
