/**
 * Lines of the arrival SAS (sold options, upsells, evening components, the arrival complement writer)
 * and their routing helpers.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const paymentsPort = require('../ports/payments');
const { todayIso: localTodayIso } = require('../../../shared/localDate');
const sessionPlacement = require('../utils/sessionPlacement');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { createFreeUnitsLedger } = require('../../pricing/utils/pricing/allowances');
const { extraLineKey, storedMidStayLines } = require('../../pricing/utils/midStayExtras');
const { notDepartureCharge } = require('../utils/departureChargeLines');
const { numberedLabel } = require('../../pricing/utils/pricing/storedLines');
const { readComplementPaidSplit } = require('../utils/complementPaidSplit');
const { parseRemovedLineContribs } = require('../utils/removedLineContribs');
const { toCents } = require('../../../shared/money');
const { upsellOutcome } = require('../utils/arrivalSasPlan');
const { hasLineId } = require('../utils/lineRowTarget');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { roundMoneyStrict } = require('../../../shared/money');
const { SAS_UPSELL_NAMES, upsellIdsOf, upsellLabelOf } = require('./reservationsModelShared');

function build(ctx) {
  const { HAS_EXTRA_GUEST_COMPLEMENT, HAS_EXTRA_GUEST_OFFERED, HAS_RCO_LINE_ID, HAS_RCO_QUANTITY, HAS_RCO_SAS_LINE_KEY, HAS_RO_CARD_NIGHTS, HAS_RO_CARD_OCCURRENCES, HAS_RO_CARD_PERSONS, HAS_RO_SAS_ARRIVAL_ORIGIN, HAS_RO_SAS_SESSION_UNITS, HAS_RR_COMPONENTS, applyOfferedComplementExtras, arrivalComplementEngine, bookingLines, catalogue, database, hasTable, model, reapplyComplementOverride } = ctx;
  // specs/pricing/pricing-components.md rule 41 — the free units an arrival SAS sale may spend: the grant the stay was sold with (its tariff
  // snapshot), else the lodging's catalogue, on an own-channel stay only — the very grant the fiche's engine reads. The SAS sells an
  // article no fiche line holds (its own earlier line is replaced), so the whole grant is left for it.
  const sasFreeUnitsGrant = (reservationId, res) => {
    if (!Number(res.hasPlatform) || !isDirectChannel(res.platform)) return () => 0;
    const snapshot = bookingLines.getPricingSnapshot(reservationId) || {};
    const lockedOptionsById = new Map((snapshot.lockedOptionLines || []).filter((l) => l && l.optionId != null).map((l) => [Number(l.optionId), l]));
    const ledger = createFreeUnitsLedger({
      lockedTariff: snapshot.lockedTariff || null,
      optionsById: new Map(catalogue.applicableOptions(res.propertyId).map((o) => [Number(o.id), o])),
      lockedOptionsById,
      isDirectBooking: true,
    });
    return (optionId) => ledger.grantedFreeUnitsFor(optionId);
  };
  // specs/resources/resource-hourly-scheduling.md rule 19 — the line's stored sessions the planning would not put on its grid, flagged for the fiche picker (`{ 'date|start|end': 'chained' | 'offGrid' }`).
  const sessionPlacementsOf = (line, reservationId) => {
    if (!Array.isArray(line.sessions) || line.sessions.length === 0) return {};
    const otherUses = require('../../catalogue/models/resourceOtherUsesModel').buildModel(database);
    const settings = otherUses.placementSettings(line.resourceId);
    // Nothing is excluded: the stay's other lines of the resource and its linked outside bookings are uses too, as the save counts them (firstMisplacedSession / postedOn).
    return settings ? sessionPlacement.offGridPlacements(line.sessions, settings, (date) => [
      ...otherUses.occupiedOn({ resourceId: line.resourceId, date }),
      ...otherUses.storedSessions({ reservationId, resourceId: line.resourceId }).filter((s) => String(s.date).slice(0, 10) === date),
    ]) : {};
  };
  // specs/linen/bathrobe-stay-option.md §10 — a SAS-origin row of an equipment article holds either the sessions' units (`sasSessionUnits` > 0, NULL = all of its units: what
  // such a row meant before the arrival SAS could sell stay bathrobes) or the STAY's bathrobes (the upsell's row, `sasSessionUnits = 0`). An article of no resource has no session row.
  // The upsell writes and reads the row that is not the sessions'; the sold-options writer the row that is not the stay's.
  const sasRowsOfArticle = (reservationId, optionId) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN) return [];
    const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
    return database.prepare(`SELECT rowid AS rid, optionId, ${HAS_RO_SAS_SESSION_UNITS ? 'sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options
      WHERE reservationId = ? AND optionId = ? AND COALESCE(sasArrivalOrigin, 0) = 1 ORDER BY rowid`).all(reservationId, optionId)
      .map((row) => ({ ...row, session: row.sasSessionUnits == null ? equipment.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0, stay: row.sasSessionUnits != null && Number(row.sasSessionUnits) === 0 }));
  };
  const sasStayRowOf = (reservationId, optionId) => sasRowsOfArticle(reservationId, optionId).find((row) => !row.session) || null;
  const sasSoldRowOf = (reservationId, optionId) => sasRowsOfArticle(reservationId, optionId).find((row) => !row.stay) || null;
  // A custom line keeps its count (specs/sas/arrival-departure-sas.md rule 29); minimal test schemas lack it.
  // Loop t3 T3-3 — a custom line carries its moment and its own discount like an option row (`ro.*`), so the readers of the detail (the arrival SAS
  // recap) judge it the same way. Read when asked: the columns are added by the pricing-lines migration.
  const customLineFacts = () => {
    const columns = new Set(database.prepare('PRAGMA table_info(reservation_custom_options)').all().map((c) => c.name));
    return ['collectAt', 'discountCents'].filter((name) => columns.has(name)).map((name) => `\n          rco.${name} as ${name},`).join('');
  };
  // specs/accounting/accounting-books-the-money-collected.md rule 17 — the contribs of paid lines since removed, as the contrib
  // readers below want them. Guarded: a minimal schema has no such column.
  const removedContribsOf = (reservationId) => {
    let raw = null;
    try { raw = database.prepare('SELECT removedLineContribs AS raw FROM reservations WHERE id = ?').get(reservationId)?.raw; } catch { return []; }
    return parseRemovedLineContribs(raw).map((entry) => ({ a: entry.acompteContribTtc, s: entry.soldeContribTtc, bucket: entry.bucket }));
  };
  const removedOf = (removed, bucket, field) => removed.filter((entry) => entry.bucket === bucket).reduce((sum, entry) => sum + Number(entry[field] || 0), 0);
  const billedLinesOf = (reservationId) => {
    if (!database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'finalPrice')) return null;
    let t = Number(database.prepare('SELECT COALESCE(SUM(totalPrice), 0) AS t FROM reservation_options WHERE reservationId = ?').get(reservationId).t || 0);
    if (hasTable('reservation_resources')) t += Number(database.prepare('SELECT COALESCE(SUM(totalPrice), 0) AS t FROM reservation_resources WHERE reservationId = ?').get(reservationId).t || 0);
    if (hasTable('reservation_custom_options')) t += Number(database.prepare(`SELECT COALESCE(SUM(CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END), 0) AS t FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).get(reservationId).t || 0);
    // The added guests' surcharge is billed like a line: « Offrir » on it (check-in or check-out) takes it out of the total.
    if (HAS_EXTRA_GUEST_COMPLEMENT && HAS_EXTRA_GUEST_OFFERED) t += Number(database.prepare('SELECT CASE WHEN COALESCE(extraGuestSurchargeOffered, 0) = 1 THEN 0 ELSE COALESCE(extraGuestComplementSurcharge, 0) END AS t FROM reservations WHERE id = ?').get(reservationId).t || 0);
    return t;
  };
  const moveFinalPriceBy = (reservationId, before) => {
    if (before == null) return;
    const delta = roundMoneyStrict(billedLinesOf(reservationId) - before);
    if (delta !== 0) database.prepare('UPDATE reservations SET finalPrice = ROUND(COALESCE(finalPrice, 0) + ?, 2) WHERE id = ?').run(delta, reservationId);
  };
  // What the end-of-stay complement already holds, per key, for the lines the check-in routed there.
  const routedByKey = (reservationId) => {
    const detailRow = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
    return new Map(storedMidStayLines(detailRow && detailRow.endOfStayComplementDetail).map((l) => [l.key || extraLineKey(l), Number(l.amount) || 0]));
  };
  // Rule 85: the SAS-written option lines with the key the engine gives them — `opt:<id>` when it is the article's first line, its
  // `lineRef` when it is a later one — so the routing of the end-of-stay detail finds them under the key it was written with.
  const sasOptionRowsOf = (reservationId) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN) return [];
    const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
    const rows = database.prepare(`SELECT ${hasLineId(database, 'reservation_options') ? 'ro.lineId, ' : ''}ro.optionId, ro.totalPrice, ro.unitPrice, COALESCE(ro.sasArrivalOrigin, 0) AS sasArrivalOrigin, o.title,
      ${HAS_RO_SAS_SESSION_UNITS ? 'ro.sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options ro LEFT JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ?`).all(reservationId);
    return keyLines('reservation_options', rows).filter(({ row }) => Number(row.sasArrivalOrigin) === 1).map(({ row, key }) => ({
      ...row,
      key,
      session: row.sasSessionUnits == null ? equipment.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0,
      stay: row.sasSessionUnits != null && Number(row.sasSessionUnits) === 0,
    }));
  };
  // The key a run's write gives an article it sells: the SAS line it already has, else the article's first line (the writer takes it over). An article may hold two SAS lines
  // (the stay's bathrobes of the upsell, the sessions' units of the sale): `forUpsell` picks the first, the sale the other.
  const sasKeyOf = (rows, optionId, forUpsell = false) => {
    const own = rows.filter((r) => Number(r.optionId) === Number(optionId));
    const found = own.find((r) => (forUpsell ? !r.session : !r.stay));
    if (found) return found.key;
    return own.length > 0 ? `${extraLineKey({ optionId })}:${forUpsell ? 'stay' : 'sessions'}` : extraLineKey({ optionId });
  };
  const sasStayRowIn = (rows, optionId) => rows.find((r) => Number(r.optionId) === Number(optionId) && !r.session) || null;
  const sasCustomRowsOf = (reservationId) => database.prepare(
    'SELECT description, SUM(CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END) AS total FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1 GROUP BY lower(trim(description))',
  ).all(reservationId);
  // What a COLLECTED arrival complement already holds, per SAS-origin line — an option (sale, ménage, linge de toilette) or a
  // custom item (linen piece, a plugin's supplement) (arrival-departure-sas.md rules 34-35): the stored amount of the row, less
  // what an earlier run already routed to the end-of-stay detail for that key. A re-opened check-in that sends the same lines again
  // must bill only what they add beyond it — never the whole line a second time.
  const collectedHoldByKey = (reservationId) => {
    const held = new Map();
    // The collected complement's own entry, stamped at collection, is what it holds per key — it does not move when a re-run
    // lowers or drops the row, so a line put back is never billed a second time. A legacy row without the entry reads the rows.
    let split = null;
    try { split = readComplementPaidSplit(database.prepare('SELECT complementPaidSplit, complementAmount FROM reservations WHERE id = ?').get(reservationId)); } catch { split = null; }
    if (split && Array.isArray(split.lines)) {
      for (const l of split.lines) if (l && l.key) held.set(l.key, round2((held.get(l.key) || 0) + Number(l.cents || 0) / 100));
      return held;
    }
    const routed = routedByKey(reservationId);
    const hold = (key, total) => { if (key) held.set(key, Math.max(0, round2(Number(total || 0) - (routed.get(key) || 0)))); };
    sasOptionRowsOf(reservationId).forEach((r) => hold(r.key, r.totalPrice));
    sasCustomRowsOf(reservationId).forEach((r) => hold(extraLineKey({ isCustom: true, title: r.description }), r.total));
    return held;
  };
  // The SAS-origin lines the stay carries once this run is written, per key: what the run sells (sales), decides on the ménage and
  // the linge de toilette (upsells), and the custom items it sends (replaced as a whole) — the rows it leaves alone stay as they are.
  const sasLinesAfter = (reservationId, { upsells, intents, sales, items }) => {
    const rows = sasOptionRowsOf(reservationId);
    const after = new Map();
    rows.forEach((r) => after.set(r.key, { label: r.title || 'Prestation', unitPrice: round2(r.unitPrice), total: round2(r.totalPrice) }));
    const decisions = SAS_UPSELL_NAMES.map((name) => {
      const offer = upsells[name];
      const label = upsellLabelOf(name, offer);
      const stored = offer && offer.optionId != null ? sasStayRowIn(rows, offer.optionId) : null;
      return { offer, label, outcome: upsellOutcome({ offer, stored, wanted: intents[name].wanted, offered: intents[name].offered }) };
    });
    const upsellKeys = new Set(decisions.filter((d) => d.offer && d.offer.optionId != null).map((d) => sasKeyOf(rows, d.offer.optionId, true)));
    if (sales) {
      [...after.keys()].filter((k) => !upsellKeys.has(k)).forEach((k) => after.delete(k));
      sales.forEach((l) => after.set(sasKeyOf(rows, l.optionId), { label: l.title, unitPrice: round2(l.unitPrice), total: round2(l.totalPrice) }));
    }
    for (const { offer, label, outcome } of decisions) {
      if (!offer || offer.optionId == null) continue;
      const key = sasKeyOf(rows, offer.optionId, true);
      if (outcome.action === 'write') after.set(key, { label, unitPrice: round2(offer.unitPrice), total: outcome.total });
      else if (outcome.action === 'delete') after.delete(key);
    }
    const customs = new Map();
    for (const it of items || []) {
      const key = extraLineKey({ isCustom: true, title: it.label });
      if (!key) continue;
      const total = round2((customs.get(key) ? customs.get(key).total : 0) + (it.offered ? 0 : Number(it.amount) || 0));
      customs.set(key, { label: String(it.label).trim(), unitPrice: total, total });
    }
    customs.forEach((v, k) => after.set(k, v));
    return after;
  };
  // Beyond-hold per key, and what this run ADDS to the end-of-stay complement (the very amount the recap announces): the lines'
  // total less what the collected complement holds, less what the end-of-stay detail already carries for the key.
  const frozenRouting = (reservationId, after) => {
    const held = collectedHoldByKey(reservationId);
    const routed = routedByKey(reservationId);
    const beyond = new Map();
    let added = 0;
    // Rule 36 — a SAS-origin line whose money already sits in the end-of-stay complement and which this run lowers or drops.
    const previous = new Set([
      ...sasOptionRowsOf(reservationId).map((r) => r.key),
      ...sasCustomRowsOf(reservationId).map((r) => extraLineKey({ isCustom: true, title: r.description })),
    ].filter(Boolean));
    let shrinks = false;
    previous.forEach((key) => {
      const line = after.get(key);
      const over = line ? Math.max(0, round2(line.total - (held.get(key) || 0))) : 0;
      if ((routed.get(key) || 0) > over + 0.004) shrinks = true;
    });
    after.forEach((line, key) => {
      const over = Math.max(0, round2(line.total - (held.get(key) || 0)));
      beyond.set(key, over);
      added += Math.max(0, round2(over - (routed.get(key) || 0)));
    });
    return { beyond, added: round2(added), shrinks };
  };
  // The arrival SAS's row writers, shared by the commit and by the plan's rolled-back run (pricing-components.md rule 90.1).
  const writeSoldOptions = (reservationId, lines, upsellOptionIds) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN || !lines) return;
    const keep = new Set(lines.map((l) => Number(l.optionId)));
    const drop = database.prepare('DELETE FROM reservation_options WHERE rowid = ?');
    const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
    for (const row of database.prepare(`SELECT rowid AS rid, optionId, ${HAS_RO_SAS_SESSION_UNITS ? 'sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1`).all(reservationId)) {
      const id = Number(row.optionId);
      if (keep.has(id)) continue;
      // The upsell's own row (the stay's bathrobes) is its answer to give: only the sessions' units of that article leave with the sale.
      if (!upsellOptionIds.has(id) || (row.sasSessionUnits == null ? equipment.has(id) : Number(row.sasSessionUnits) > 0)) drop.run(row.rid);
    }
    const occColumn = HAS_RO_CARD_OCCURRENCES;
    const perColumn = HAS_RO_CARD_PERSONS;
    const nightsColumn = HAS_RO_CARD_NIGHTS;
    // Update-then-insert, not ON CONFLICT: the article is no longer a key of the line tables (rule 85), so there is no conflict target.
    const unitsColumn = HAS_RO_SAS_SESSION_UNITS;
    const insert = database.prepare(`
      INSERT INTO reservation_options
        (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, sasArrivalOrigin${occColumn ? ', cardOccurrences' : ''}${perColumn ? ', cardPersons' : ''}${nightsColumn ? ', cardNights' : ''}${unitsColumn ? ', sasSessionUnits' : ''})
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, 1${occColumn ? ', ?' : ''}${perColumn ? ', ?' : ''}${nightsColumn ? ', ?' : ''}${unitsColumn ? ', ?' : ''})
    `);
    const update = database.prepare(`
      UPDATE reservation_options SET
        quantity = ?, unitPrice = ?, billedUnits = ?, priceType = ?, totalPrice = ?,
        inComplement = 1, sasArrivalOrigin = 1${occColumn ? ', cardOccurrences = ?' : ''}${perColumn ? ', cardPersons = ?' : ''}${nightsColumn ? ', cardNights = ?' : ''}${unitsColumn ? ', sasSessionUnits = ?' : ''}
      WHERE rowid = ?
    `);
    // The row a sale writes is the article's SAS row that is not the upsell's (the stay's bathrobes); it returns that row.
    const upsert = {
      run: (reservationIdParam, optionIdParam, ...rest) => {
        const target = sasSoldRowOf(reservationIdParam, optionIdParam);
        if (target) { update.run(...rest, target.rid); return target.rid; }
        return Number(insert.run(reservationIdParam, optionIdParam, ...rest).lastInsertRowid);
      },
    };
    // Rule 26 — the free units the sale spent stay with its line (`{ freeUnits, amount }`, NULL when none), as the fiche's writer stores them.
    const hasAllowanceUsed = database.prepare('PRAGMA table_info(reservation_options)').all().some((c) => c.name === 'allowanceUsed');
    const storeAllowance = hasAllowanceUsed ? database.prepare('UPDATE reservation_options SET allowanceUsed = ? WHERE rowid = ?') : null;
    for (const l of lines) {
      const params = [reservationId, l.optionId, l.quantity, l.unitPrice, l.billedUnits, l.priceType, l.totalPrice];
      if (occColumn) params.push(l.cardOccurrences && l.cardOccurrences.length ? JSON.stringify(l.cardOccurrences) : null);
      // Only a deliberately reduced (or raised) number of covers is stored; NULL keeps the line
      // following the party (specs/options/card-option-served-persons.md §3.1 rule 4).
      if (perColumn) params.push(l.cardPersons != null ? Number(l.cardPersons) : null);
      if (nightsColumn) params.push(l.cardNights != null ? Number(l.cardNights) : null);
      // What the sessions' sale says of itself: every unit of the row is the sessions' (an article of no resource stores nothing).
      if (unitsColumn) params.push(equipment.has(Number(l.optionId)) ? Number(l.quantity) : null);
      const rid = upsert.run(...params);
      if (storeAllowance) {
        storeAllowance.run(Number(l.freeUnits) > 0 ? JSON.stringify({ freeUnits: Number(l.freeUnits), amount: Number(l.freeUnitsAmount || 0) }) : null, rid);
      }
    }
  };
  // A SAS line numbered because its label was taken (« Bière locale (2) ») is the line of « Bière locale ».
  const sasBaseLabel = (label) => String(label).trim().replace(/ \(\d+\)$/, '');
  // The SAS-origin custom lines (linen pieces, a plugin's supplements), shared by the two branches. A re-run changes the line it
  // already wrote in place (same row, same identity: rule 14, reopen-completed-sas rule 4), appends a new one, and removes only the one
  // the selection no longer holds; a line is matched by the key its plugin gave it, else by its label.
  const rewriteSasCustomItems = (reservationId, items) => {
    const rows = database.prepare(`SELECT id, description${HAS_RCO_SAS_LINE_KEY ? ', sasLineKey' : ''} FROM reservation_custom_options
      WHERE reservationId = ? AND sasArrivalOrigin = 1 ORDER BY sortOrder, id`).all(reservationId);
    // Loop t3 T3-7 — a line is found by its own label first: two items whose labels differ only by a « (n) » of their own (« Drap-housse (140) »,
    // « Drap-housse (160) », operator-editable) are two lines. Only a row this SAS numbered itself (« Bière locale (2) ») is found by its base label.
    // Loop t16 S16-3 c — a label is the line's key as everywhere else (`extraLineKey`: case and spacing aside), so a re-run that changes only
    // the case of an item keeps its row, as the fiche does.
    const labelKey = (label) => String(label).trim().toLowerCase().replace(/\s+/g, ' ');
    const identity = (key, label) => (key ? `key:${key}` : `label:${labelKey(label)}`);
    const held = new Map();
    for (const row of rows) {
      const k = identity(HAS_RCO_SAS_LINE_KEY ? row.sasLineKey : null, row.description);
      if (!held.has(k)) held.set(k, []);
      held.get(k).push(row.id);
    }
    const kept = new Set();
    let sort = Number(database.prepare('SELECT COALESCE(MAX(sortOrder), -1) AS m FROM reservation_custom_options WHERE reservationId = ?').get(reservationId).m) + 1;
    const update = database.prepare(`UPDATE reservation_custom_options SET description = ?, amount = ?, offered = ?, inComplement = 1${HAS_RCO_QUANTITY ? ', quantity = ?' : ''} WHERE id = ?`);
    // A line a plugin bills carries its key (rule 7), so the dialog never takes it for its own.
    const insert = HAS_RCO_SAS_LINE_KEY
      ? database.prepare('INSERT INTO reservation_custom_options (reservationId, description, amount, offered, sortOrder, inComplement, sasArrivalOrigin, sasLineKey) VALUES (?, ?, ?, ?, ?, 1, 1, ?)')
      : database.prepare('INSERT INTO reservation_custom_options (reservationId, description, amount, offered, sortOrder, inComplement, sasArrivalOrigin) VALUES (?, ?, ?, ?, ?, 1, 1)');
    // The count rides along (« Taie d'oreiller ×2 », rule 29), written apart so the guarded statements above stay valid on a schema without the column.
    const setQuantity = HAS_RCO_QUANTITY ? database.prepare('UPDATE reservation_custom_options SET quantity = ? WHERE id = ?') : null;
    // Rule 94 (loop t2 N-4) — a new SAS line whose label the stay already holds (a sale of the shop, a line of the fiche) is numbered, as a
    // sale's is; a line this SAS wrote keeps the label it was given, so a re-run finds it again.
    const description = new Map(rows.map((row) => [row.id, row.description]));
    const numberedOf = (label) => {
      const base = labelKey(label);
      const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(\\d+\\)$`);
      for (const [k, queue] of held) {
        if (k.startsWith('label:') && queue.length && pattern.test(k.slice(6)) && sasBaseLabel(k.slice(6)) === base) return queue.shift();
      }
      return null;
    };
    const plan = items.map((it) => {
      const label = String(it.label).trim();
      const queue = held.get(identity(it.sasLineKey || null, label));
      return { it, label, id: queue && queue.length ? queue.shift() : null };
    });
    for (const step of plan) if (step.id == null && !step.it.sasLineKey) step.id = numberedOf(step.label);
    const keyOfLabel = (text) => extraLineKey({ isCustom: true, description: text });
    const taken = new Set([
      ...database.prepare(`SELECT description FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 0${notDepartureCharge(database)}`)
        .all(reservationId).map((row) => keyOfLabel(row.description)),
      ...plan.filter((step) => step.id != null).map((step) => keyOfLabel(description.get(step.id))),
    ]);
    for (const { it, label, id } of plan) {
      const amount = roundMoneyStrict(it.amount);
      const qty = Math.max(1, Math.round(Number(it.qty) || 1));
      if (id != null) {
        // A row this SAS numbered (« Bière locale (2) ») keeps its number; any other row takes the item's text (a case change included).
        const stored = description.get(id);
        const keeps = stored !== sasBaseLabel(stored) && labelKey(sasBaseLabel(stored)) === labelKey(label) ? stored : label;
        update.run(keeps, amount, it.offered ? 1 : 0, ...(HAS_RCO_QUANTITY ? [qty] : []), id);
        kept.add(id);
      } else {
        const numbered = numberedLabel(label, taken);
        taken.add(keyOfLabel(numbered));
        const inserted = insert.run(reservationId, numbered, amount, it.offered ? 1 : 0, sort, ...(HAS_RCO_SAS_LINE_KEY ? [it.sasLineKey || null] : []));
        if (setQuantity && qty > 1) setQuantity.run(qty, inserted.lastInsertRowid);
        sort += 1;
      }
    }
    for (const row of rows) {
      if (!kept.has(row.id)) database.prepare('DELETE FROM reservation_custom_options WHERE id = ?').run(row.id);
    }
  };
  // specs/sas/sas-upsells-activate-catalogue-option.md §3.1-§3.2 — the ménage and the linge de
  // toilette activate their CATALOGUE option (so the laundry + linen stock finally count them),
  // priced by the engine, routed to the complement, tagged `sasArrivalOrigin` so a re-run may
  // remove them. Tri-state: `undefined` = step not shown → leave the reservation alone. An
  // option the operator sold from the fiche (`sasArrivalOrigin = 0`) is NEVER touched.
  // The sold-options writer is handed the two upsells' option ids, to know which rows it must never remove.
  // specs/sas/sas-offer-complement-lines.md §3.2 rule 8 — « Offrir » is NOT « Non merci »: an
  // offered upsell stays activated (the laundry + the linen stock count it) but is stored at
  // `totalPrice = 0`, so it costs the guest nothing and drops out of the complement.
  const applyUpsell = (reservationId, offer, wanted, offered) => {
    if (!HAS_RO_SAS_ARRIVAL_ORIGIN || wanted === undefined || !offer || !offer.optionId) return;
    if (offer.present && !offer.sasOrigin) return;
    if (wanted) {
      if (offer.totalPrice <= 0) return;
      const upsellTotal = offered ? 0 : offer.totalPrice;
      const upsellOffered = offered ? 1 : 0;
      // The count of the two linen upsells (specs/linen/bathrobe-stay-option.md rules 4-6): the bathrobe is `quantity` units, the bath linen the people it serves
      // (`cardPersons`, NULL = the whole party). A line sold at arrival never follows the party (rule 5), so the follow flag is 0.
      const quantity = Number(offer.quantity) > 0 ? Number(offer.quantity) : 1;
      const typed = [];
      if (HAS_RO_CARD_PERSONS && offer.cardPersons !== undefined) typed.push(['cardPersons', offer.cardPersons]);
      // The upsell's units are the STAY's: the row says none of them belongs to the sessions, and the row the sessions' sale wrote (same article) is left alone.
      if (HAS_RO_SAS_SESSION_UNITS) typed.push(['sasSessionUnits', 0]);
      const extra = typed.map(([column]) => `, ${column} = ?`).join('');
      const target = sasStayRowOf(reservationId, offer.optionId);
      if (target) {
        database.prepare(`
          UPDATE reservation_options SET
            quantity = ?, unitPrice = ?, billedUnits = ?, priceType = ?, totalPrice = ?,
            offered = ?, inComplement = 1, sasArrivalOrigin = 1${extra}
          WHERE rowid = ?
        `).run(quantity, offer.unitPrice, offer.billedUnits, offer.priceType, upsellTotal, upsellOffered, ...typed.map(([, value]) => value), target.rid);
      } else {
        database.prepare(`
          INSERT INTO reservation_options
            (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, sasArrivalOrigin${typed.map(([column]) => `, ${column}`).join('')})
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1${typed.map(() => ', ?').join('')})
        `).run(reservationId, offer.optionId, quantity, offer.unitPrice, offer.billedUnits, offer.priceType, upsellTotal, upsellOffered, ...typed.map(([, value]) => value));
      }
    } else if (offer.sasOrigin) {
      const target = sasStayRowOf(reservationId, offer.optionId);
      if (target) database.prepare('DELETE FROM reservation_options WHERE rowid = ?').run(target.rid);
    }
  };
  const parseComponents = (raw) => { try { const list = raw ? JSON.parse(raw) : null; return Array.isArray(list) ? list : []; } catch { return []; } };
  const eveningCentsOf = (raw) => parseComponents(raw).filter((c) => c && c.kind === 'evening').reduce((sum, c) => sum + (Number(c.cents) || 0), 0);
  const sessionLineOf = (reservationId, resourceId) => (HAS_RR_COMPONENTS && HAS_RCO_LINE_ID ? database.prepare(`SELECT lineId, quantity, unitPrice, billedUnits,
      totalPrice, offered, COALESCE(inComplement, 0) AS inComplement, settlementRef, components FROM reservation_resources
      WHERE reservationId = ? AND resourceId = ? AND COALESCE(quantity, 0) > 0 ORDER BY lineId LIMIT 1`).get(reservationId, resourceId) || null : null);
  // The resource's line that holds only an evening (no hours, written by the SAS), when the stay has one.
  const eveningLineOf = (reservationId, resourceId) => (HAS_RR_COMPONENTS && HAS_RCO_LINE_ID ? database.prepare(`SELECT lineId, components FROM reservation_resources
      WHERE reservationId = ? AND resourceId = ? AND COALESCE(billedUnits, 0) = 0 AND components LIKE '%"evening"%' ORDER BY lineId DESC LIMIT 1`)
    .get(reservationId, resourceId) || null : null);
  const holdsLegacyLine = (reservationId, sasLineKey) => Boolean(HAS_RCO_SAS_LINE_KEY && database.prepare(
    'SELECT 1 FROM reservation_custom_options WHERE reservationId = ? AND sasLineKey = ?',
  ).get(reservationId, sasLineKey));
  // `open`: the arrival complement is not collected. Returns the items to write as SAS lines and the components to put on a session line.
  const splitComponentItems = (reservationId, items, { open }) => {
    const lines = [];
    const hosted = [];
    for (const item of items) {
      const component = item.component && item.component.kind === 'evening' ? item.component : null;
      if (!component) { lines.push(item); continue; }
      const host = sessionLineOf(reservationId, Number(component.resourceId));
      if (!host || holdsLegacyLine(reservationId, item.sasLineKey)) { if (item.amount > 0) lines.push(item); continue; }
      const hostOpen = open && Number(host.inComplement) === 1 && Number(host.offered || 0) !== 1 && !host.settlementRef;
      if (hostOpen) { hosted.push({ ...item, lineId: Number(host.lineId) }); continue; }
      const beyond = Math.max(0, round2(item.amount - eveningCentsOf(host.components) / 100));
      // Rule 90.3 — on a complement not yet collected the evening beyond the session line is a line of the resource holding only that
      // component (set, never added; gone at 0 €). A collected complement keeps #1032's routing of the SAS line.
      if (open) {
        const own = eveningLineOf(reservationId, Number(component.resourceId));
        if (own || beyond > 0) hosted.push({ ...item, amount: beyond, lineId: own ? Number(own.lineId) : null, eveningOnly: true, resourceId: Number(component.resourceId) });
        continue;
      }
      if (beyond > 0) lines.push({ ...item, amount: beyond });
    }
    return { lines, hosted };
  };
  // The session line's components: its sold hours, the free minutes they netted, the evening of the placed sessions; the total is their sum.
  const writeEveningComponent = (reservationId, { lineId, amount, eveningOnly, resourceId }) => {
    if (eveningOnly) { writeEveningLine(reservationId, { lineId, amount, resourceId }); return; }
    const row = database.prepare('SELECT unitPrice, billedUnits, totalPrice, components FROM reservation_resources WHERE reservationId = ? AND lineId = ?').get(reservationId, lineId);
    if (!row) return;
    const evening = Math.round(Number(amount || 0) * 100);
    const before = eveningCentsOf(row.components);
    if (evening === before) return;
    const net = Math.round(Number(row.totalPrice || 0) * 100) - before;
    const hours = Number(row.billedUnits) || 0;
    const unitPrice = Number(row.unitPrice) || 0;
    const base = Math.round(hours * unitPrice * 100);
    const free = net - base;
    const components = [
      { kind: 'base', hours, unitPrice, cents: base },
      { kind: 'evening', cents: evening },
      { kind: 'free', minutes: unitPrice > 0 ? Math.round((-free / (unitPrice * 100)) * 60) : 0, cents: free },
    ];
    database.prepare('UPDATE reservation_resources SET totalPrice = ?, components = ? WHERE reservationId = ? AND lineId = ?')
      .run((net + evening) / 100, JSON.stringify(components), reservationId, lineId);
  };
  // Rule 90.3 — the line that holds only an evening: no hours, its total its evening component, collected at the arrival; deleted at 0 €.
  const writeEveningLine = (reservationId, { lineId, amount, resourceId }) => {
    const cents = Math.round(Number(amount || 0) * 100);
    if (lineId != null && cents <= 0) {
      database.prepare('DELETE FROM reservation_resources WHERE reservationId = ? AND lineId = ?').run(reservationId, lineId);
      return;
    }
    const components = JSON.stringify([{ kind: 'evening', cents }]);
    if (lineId != null) {
      database.prepare('UPDATE reservation_resources SET totalPrice = ?, components = ? WHERE reservationId = ? AND lineId = ?').run(cents / 100, components, reservationId, lineId);
      return;
    }
    if (cents <= 0) return;
    const has = new Set(database.prepare('PRAGMA table_info(reservation_resources)').all().map((c) => c.name));
    const values = {
      reservationId, resourceId, quantity: 0, unitPrice: 0, billedUnits: 0, priceType: 'per_hour', totalPrice: cents / 100, offered: 0, inComplement: 1, components,
      ...(has.has('source') ? { source: 'sas' } : {}),
      ...(has.has('collectAt') ? { collectAt: 'arrival', collectAtDefault: 'arrival' } : {}),
      ...(has.has('soldAt') ? { soldAt: localTodayIso() } : {}),
    };
    const names = Object.keys(values);
    database.prepare(`INSERT INTO reservation_resources (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((n) => values[n]));
  };
  // Rule 90.1 — the arrival SAS's write on a complement not yet collected: the pre-existing lines' « Offrir », the SAS-origin rows replaced,
  // then the complement the ENGINE gives the stay those rows make (the fiche's save, played and rolled back), the operator's adjustment
  // re-applied. The commit runs it; the plan runs it inside a transaction it rolls back, so the preview and the commit are one computation.
  // A model built on a database the fiche's save does not run on (unit fixtures with partial schemas) has no engine: it keeps the
  // arithmetic the plan hands it (`arithmetic`).
  // Rule 122 (loop t9 S9-1) — the money of the stored complement the engine of today routes to the acompte / solde instead (the same stay
  // sum, split otherwise: e.g. the tourist tax the engine puts in a solde made unpaid again). The commit writes only the arrival complement,
  // so it keeps that money where the stay stores it — the engine's figure plus this gap — and the stay's total never moves. A stored
  // complement the engine's buckets do not explain (another sum) is not carried: the engine's figure stands (rule 90.1).
  const complementRoutedElsewhereCents = (reservationId) => {
    const stored = model.getRow(reservationId);
    if (!stored) return 0;
    let quote;
    try {
      quote = require('../utils/storedReservationQuote').quoteStoredReservation(database, stored);
    } catch {
      return 0;
    }
    if (!quote || quote.error || stored.complementAmountOverride != null) return 0;
    const sum = (r) => toCents(r.depositAmount) + toCents(r.balanceAmount) + toCents(r.complementAmount);
    const gap = toCents(stored.complementAmount) - toCents(quote.complementAmountAuto ?? quote.complementAmount);
    return gap !== 0 && sum(stored) === sum({ ...quote, complementAmount: quote.complementAmountAuto ?? quote.complementAmount }) ? gap : 0;
  };
  const writeArrivalComplement = (reservationId, {
    items, hosted = [], sales, upsells, offeredExtras, intents, arithmetic,
  }) => {
    // Rule 33 of domain-privatization — the engine would price a stay composed by a plugin that is off as a one-property stay: the commit is refused (the plan only shows the arithmetic).
    const unavailable = arrivalComplementEngine ? require('../utils/staySeams').writeRefusal(database, reservationId) : null;
    if (unavailable) {
      throw Object.assign(new Error(unavailable.error), { stayUnavailable: true, refusal: { status: unavailable.status, body: { error: unavailable.code, message: unavailable.error } } });
    }
    // Rule 109 (loop t7 S7-1) — a paid line whose « Offert » the recap unticks is billed again: the note money it had freed comes back the way
    // the fiche's save takes it (obligation closed, credit given back to the plan), in the plan and the commit alike. Engine-backed models only.
    // Rule 118 (loop t8 S8-2) — and a paid line the recap offers frees its note money the way the line API does: credited to what the stay still
    // asks (the solde, the acompte not yet paid) before the paid-line judgment weighs what is left.
    const paidWayBack = arrivalComplementEngine ? paymentsPort.paidLineJudgment.wayBack(database, reservationId, {
      quoteOf: (r) => require('../utils/storedReservationQuote').quoteStoredReservation(database, r),
      billedCents: () => Math.round(Number(billedLinesOf(reservationId) || 0) * 100),
      midStay: (lines) => model.syncMidStayComplement(reservationId, lines),
    }) : null;
    const routedElsewhere = arrivalComplementEngine ? complementRoutedElsewhereCents(reservationId) : 0;
    applyOfferedComplementExtras(reservationId, offeredExtras, { skipSasOrigin: true });
    const upsellOptionIds = upsellIdsOf(upsells);
    rewriteSasCustomItems(reservationId, items);
    hosted.forEach((component) => writeEveningComponent(reservationId, component));
    SAS_UPSELL_NAMES.forEach((name) => applyUpsell(reservationId, upsells[name], intents[name].wanted, intents[name].offered));
    writeSoldOptions(reservationId, sales, upsellOptionIds);
    const engineAfter = arrivalComplementEngine ? round2(Math.max(0, toCents(arrivalComplementEngine(reservationId)) + routedElsewhere) / 100) : arithmetic;
    database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(engineAfter, reservationId);
    reapplyComplementOverride(reservationId, engineAfter);
    if (paidWayBack) paidWayBack.settle();
    const stored = round2(database.prepare('SELECT complementAmount FROM reservations WHERE id = ?').get(reservationId).complementAmount);
    return { engineAfter, stored };
  };
  return { applyUpsell, billedLinesOf, customLineFacts, eveningCentsOf, frozenRouting, moveFinalPriceBy, removedContribsOf, removedOf, rewriteSasCustomItems, sasCustomRowsOf, sasFreeUnitsGrant, sasLinesAfter, sasOptionRowsOf, sessionPlacementsOf, splitComponentItems, writeArrivalComplement, writeSoldOptions };
}

module.exports = { build };
