/**
 * The J-2 reminder gives the route to the estate from the guests' stay app (specs/guest-app/guest-app-come-to-estate.md rules 14-17): a stored J-2 template gets the
 * route block right after its address block, or else right after the first « - » line that speaks of the GPS (a J-2 whose address was
 * written by hand), or else right before the arrival-time block, or is left alone when none is there. FR and EN are judged independently;
 * a template already holding the block is untouched; every other character stays. `updatedAt` moves only when a column changed.
 */

const { BLOCK: ARRIVAL_TIME_BLOCK } = require('./migrateJ2ArrivalTimeLine');

const ROUTE_BLOCK = '{{#if hasRouteAppParagraph}}{{routeAppParagraph}}\n{{/if}}';
const ADDRESS_BLOCK = '{{#if hasAddressParagraph}}{{addressParagraph}}\n{{/if}}';

const GPS_LINE = /^- .*\bGPS\b.*\n/m;

const withBlock = (text) => {
  if (typeof text !== 'string' || text.includes('hasRouteAppParagraph')) return text;
  const address = text.indexOf(ADDRESS_BLOCK);
  if (address !== -1) {
    const end = address + ADDRESS_BLOCK.length;
    return `${text.slice(0, end)}${ROUTE_BLOCK}${text.slice(end)}`;
  }
  const gps = GPS_LINE.exec(text);
  if (gps) {
    const end = gps.index + gps[0].length;
    return `${text.slice(0, end)}${ROUTE_BLOCK}${text.slice(end)}`;
  }
  const time = text.indexOf(ARRIVAL_TIME_BLOCK);
  if (time !== -1) return `${text.slice(0, time)}${ROUTE_BLOCK}${text.slice(time)}`;
  return text;
};

/** → the number of rows rewritten (0 or 1). */
function runJ2RouteLineMigration(database) {
  const row = database.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'arrival_reminder_1d'").get();
  if (!row) return 0;
  const body = withBlock(row.body);
  const bodyEn = withBlock(row.bodyEn);
  if (body === row.body && bodyEn === row.bodyEn) return 0;
  database.prepare("UPDATE email_templates SET body = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?").run(body, bodyEn, row.id);
  return 1;
}

module.exports = { runJ2RouteLineMigration, ROUTE_BLOCK };
