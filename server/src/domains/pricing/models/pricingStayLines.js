/**
 * The stay lines of the pricing refonte, written live (specs/pricing/pricing-components.md §3 rules 74-79, §5; owner decisions Q16).
 *
 *   `stampFicheLines(db, reservationId, soldAt, before, { rowBefore })` — the lines a fiche save wrote and left unstamped get their
 *       moment (`collectAt`), article, family, label and sale date (L1 columns of the three line tables).
 *   `syncStayLines(db, reservationId, opts)` — the two stay lines (« Hébergement », « Taxe de séjour »), kept current by every save (L3).
 *
 * Both only ADD stored figures to a stay: no amount column is rewritten (rule 36). The columns and tables themselves belong
 * to `schema.sql`; the boot backfills of the releases up to v4.30.0 are gone (specs/tech/migrations-baseline.md).
 */

const { toCents: cents } = require('../../../shared/money');
const { legacyCollectAt, keysAboveBaseline } = require('../utils/pricing/legacyCollectAt');
const { extraLineKey } = require('../utils/pricing/storedLines');
const { storedMidStayLines, resolveMidStaySplit } = require('../utils/pricing/settlement');

const endOfStayCollected = (stay) => Number(stay.endOfStayComplementPaid || 0) === 1 || Number(stay.endOfStayComplementPaidCash || 0) === 1;
// What a collected end-of-stay complement froze, key by key: the engine's own reading of it.
const collectedMidStayKeys = (stay) => Object.entries(resolveMidStaySplit([], {
  settled: true, storedLines: storedMidStayLines(stay.endOfStayComplementDetail), notes: stay.midStaySettledNotes || null,
}).byKey || {}).filter(([, amount]) => Number(amount) > 0).map(([key]) => key);

const { makeArticle } = require('../utils/pricing/articles');
const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');
const { storedStayDiscount } = require('../utils/stayDiscountStored');

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const columnsOf = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));

const LINE_TABLES = ['reservation_options', 'reservation_resources', 'reservation_custom_options'];

// ── L1 — the line columns ───────────────────────────────────────────────────────────────────────────────────────────
function directChannelNames(db) {
  const names = new Set(['direct']);
  if (hasTable(db, 'platforms') && columnsOf(db, 'platforms').has('countsAsDirect')) {
    for (const row of db.prepare('SELECT name FROM platforms WHERE countsAsDirect = 1').all()) names.add(String(row.name).trim().toLowerCase());
  }
  return names;
}

// `only` = { reservationId, soldAt, before }: the fiche's own save stamps the lines it wrote, at the moment it wrote them, with the same derivation (loop t1 D-2).
// A line the stay already held before the save (`before`, the `<kind>:<lineId>` set) was not sold by it: a stay's first lines keep the booking's date, (loop t2 D2-1) — a receipt dated between the booking and that save must find them sold.
function backfillLineColumns(db, only) {
  if (!LINE_TABLES.every((table) => hasTable(db, table) && columnsOf(db, table).has('collectAt'))) return 0;
  const pending = [Number(only.reservationId)];
  const direct = directChannelNames(db);
  const catalogue = {
    option: db.prepare('SELECT * FROM options WHERE id = ?'),
    resource: db.prepare('SELECT * FROM resources WHERE id = ?'),
  };
  const update = (table) => db.prepare(`UPDATE ${table} SET collectAt = ?, collectAtDefault = ?, soldAt = ?, articleRef = ?, family = ?, label = ? WHERE rowid = ? AND collectAt IS NULL`);
  const updates = { reservation_options: update('reservation_options'), reservation_resources: update('reservation_resources'), reservation_custom_options: update('reservation_custom_options') };
  let changed = 0;
  for (const reservationId of pending) {
    const stay = db.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
    if (!stay) continue;
    const lines = [
      ...db.prepare('SELECT rowid AS rid, * FROM reservation_options WHERE reservationId = ? ORDER BY rowid').all(reservationId).map((row) => ({ table: 'reservation_options', row, kind: 'option', refKind: 'option', idKey: 'optionId' })),
      ...db.prepare('SELECT rowid AS rid, * FROM reservation_resources WHERE reservationId = ? ORDER BY rowid').all(reservationId).map((row) => ({ table: 'reservation_resources', row, kind: 'resource', refKind: 'resource', idKey: 'resourceId' })),
      ...db.prepare(`SELECT rowid AS rid, * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(db)} ORDER BY sortOrder, id`).all(reservationId).map((row) => ({ table: 'reservation_custom_options', row, kind: 'custom' })),
    ];
    const read = lines.map(({ row, kind, idKey }) => (kind === 'custom'
      ? { isCustom: true, description: row.description, totalPrice: row.amount, offered: row.offered, inComplement: row.inComplement }
      : { [idKey]: row[idKey], totalPrice: row.totalPrice, offered: row.offered, inComplement: row.inComplement }));
    const moments = legacyCollectAt(read, {
      platformSale: !direct.has(String(stay.platform == null ? 'direct' : stay.platform).trim().toLowerCase() || 'direct'),
      baseline: stay.arrivalExtrasBaseline || null,
      collectedMidStayKeys: endOfStayCollected(stay) ? collectedMidStayKeys(stay) : null,
    });
    // Loop t3, T3-4 — a line the fiche's own save just wrote is stamped where the engine put its money (rule 103): above the stay's baseline it is
    // collected at the departure, whatever its routing flag; a line that left the settled plan untouched and grew the arrival complement (the
    // excess of a paid plan) is collected at the arrival. The boot's reading of older rows is unchanged.
    if (only) {
      const above = keysAboveBaseline(read, stay.arrivalExtrasBaseline || null);
      const before = only.rowBefore || null;
      const toCents2 = (v) => Math.round(Number(v || 0) * 100);
      const excessToArrival = before
        && toCents2(stay.depositAmount) + toCents2(stay.balanceAmount) <= toCents2(before.depositAmount) + toCents2(before.balanceAmount)
        && toCents2(stay.complementAmount) > toCents2(before.complementAmount);
      lines.forEach(({ kind, row }, index) => {
        if (only.before && only.before.has(`${kind}:${row.lineId}`)) return;
        if (above.has(extraLineKey(read[index]))) moments[index] = 'departure';
        else if (moments[index] === 'plan' && excessToArrival && Number(row.offered || 0) !== 1) moments[index] = 'arrival';
      });
    }
    lines.forEach(({ table, row, kind, refKind, idKey }, index) => {
      let articleRef = `custom:${row.lineId}`;
      let family = null;
      let label = String(row.description || '').trim();
      if (kind !== 'custom') {
        const article = catalogue[refKind].get(row[idKey]);
        articleRef = `${refKind}:${row[idKey]}`;
        if (article) {
          // The line's own stored price type decides, like everywhere a stored line is read.
          family = makeArticle({ ...article, priceType: row.priceType }, { kind: refKind }).family;
          label = String(refKind === 'resource' ? article.name : article.title || '');
        } else {
          label = '';
        }
      }
      const bootSoldAt = (kind === 'custom' && row.createdAt) || stay.createdAt || null;
      const soldBySave = only && !(only.before && only.before.has(`${kind}:${row.lineId}`));
      const soldAt = soldBySave ? only.soldAt : bootSoldAt;
      changed += updates[table].run(moments[index], moments[index], soldAt, articleRef, family, label, row.rid).changes;
    });
  }
  return changed;
}


function stayLineTotals(db, stay) {
  const extras = db.prepare(`SELECT
      COALESCE((SELECT SUM(CAST(ROUND(totalPrice * 100) AS INTEGER)) FROM reservation_options WHERE reservationId = ? AND COALESCE(offered, 0) = 0), 0)
    + COALESCE((SELECT SUM(CAST(ROUND(totalPrice * 100) AS INTEGER)) FROM reservation_resources WHERE reservationId = ? AND COALESCE(offered, 0) = 0), 0)
    + COALESCE((SELECT SUM(CAST(ROUND(amount * 100) AS INTEGER)) FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(offered, 0) = 0${notDepartureCharge(db)}), 0) AS total`);
  // The line is what the stay stored for the lodging: the final price less the extras it also holds (rule 74).
  return {
    // Rule 7 of the stay discount: the options' and resources' shares of it ride a separate entry of the sale detail, not this line.
    accommodation: Math.max(0, cents(stay.finalPrice) + (storedStayDiscount(stay) || { extrasCents: 0 }).extrasCents - Number(extras.get(stay.id, stay.id, stay.id).total || 0)),
    touristTax: cents(stay.touristTaxTotal),
  };
}

/**
 * Live writer of the two stay lines (rule 74): a stay created or saved keeps « Hébergement » and « Taxe de
 * séjour » current. A line that exists and whose total moved is amended (`amendedAt`); the answer lists each change so the caller can
 * journal it: `[{ kind, label, fromCents, toCents }]`. `totals` (`{ accommodation, touristTax }` in cents) lets a save hand over the quote it is writing,
 * the extras being stored after the stay row. A tourist-tax line is created when the tax appears and kept at 0 when it falls.
 */
function syncStayLines(db, reservationId, { now = new Date(), totals: given = null } = {}) {
  if (!hasTable(db, 'reservation_stay_lines')) return [];
  const stay = db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(reservationId));
  if (!stay) return [];
  const totals = given || stayLineTotals(db, stay);
  const at = now.toISOString();
  const read = db.prepare('SELECT id, totalCents FROM reservation_stay_lines WHERE reservationId = ? AND kind = ?');
  const changes = [];
  for (const [kind, label, vatClass] of [['accommodation', 'Hébergement', 'accommodation'], ['touristTax', 'Taxe de séjour', 'outOfScope']]) {
    const total = totals[kind];
    const held = read.get(stay.id, kind);
    if (!held) {
      if (kind === 'touristTax' && total <= 0) continue;
      db.prepare('INSERT INTO reservation_stay_lines (reservationId, kind, label, totalCents, vatClass, soldAt) VALUES (?, ?, ?, ?, ?, ?)').run(stay.id, kind, label, total, vatClass, at);
      changes.push({ kind, label, fromCents: null, toCents: total });
    } else if (held.totalCents !== total) {
      db.prepare('UPDATE reservation_stay_lines SET totalCents = ?, amendedAt = ? WHERE id = ?').run(total, at, held.id);
      changes.push({ kind, label, fromCents: held.totalCents, toCents: total });
    }
  }
  return changes;
}

function stampFicheLines(db, reservationId, soldAt, before = null, { rowBefore = null } = {}) {
  return backfillLineColumns(db, { reservationId, soldAt, before, rowBefore });
}


module.exports = { stampFicheLines, syncStayLines };
