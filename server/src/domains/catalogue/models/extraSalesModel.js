/**
 * Extra sales model — the database side of `utils/extraSale.js` (specs/pricing/pricing-components.md §3 rules 18, 27, 37, 39, 46).
 *
 * It reads and writes the sale columns of the three line tables (`source`, `soldAt`, `collectAt`, `collectAtDefault`, `discountCents`)
 * and the stay's extras baseline; it prices nothing and decides no refusal other than the ones about a stored line.
 *
 *   lineIds(reservationId)                       the Set of `<kind>:<lineId>` the stay holds
 *   stampNewLines(reservationId, before, sale)   writes source / moment / date (and the order it belongs to) on the lines that were not in `before` → [{ label }]
 *   keyOfLine / writeCardNote                    the key a line is named by in the notes; the settled note of a card-paid sale before the arrival
 *   findLine(reservationId, ref)                 `ref` = `option:<lineId>` | `resource:<lineId>` | `custom:<lineId>` → the stored line or null
 *                                                (`settledCents`: its allocations; `paidCents`: what the notes paid on it, kept once it is offered)
 *   momentRefusal(reservationId, line, to, moments) / moveLine(reservationId, line, to)    rule 37: the 409 or null / the move, journaled by the caller
 *   lowerLine(reservationId, line, { discount, offered })  → { body, text, discountCents } | { error }   rule 39 / 14: the PUT body that offers it or carries the discount
 *   storeDiscount(line, cents, { arrivalOpen })  the line's own discount, stored once the save went through; `arrivalOpen` is the caller's
 *                                                one judge (`extraSale.arrivalOpenAt` at the gesture's `now`)
 *   withoutLine(body, line)                      the fiche's PUT body without that one line (rule 25: an unpaid line removed)
 *   stampCustomQuantities(reservationId, added, requests)  the count a sold custom line carries (« Taie d'oreiller ×2 ») and its seller's key (`fulfilmentRef`)
 *   stampIntakeLines(reservationId, platform, soldAt)  the lines a platform intake wrote and left without a moment: `platform` or `arrival` (rule 17)
 *   stampSasLines(reservationId, soldAt, { reopened })  the lines an arrival SAS wrote carry source `sas` and the arrival moment (rule 18); a reopened run flags the lines it appended
 *   openLoweredCents(reservationId)              the open `lineLowered` obligations, in cents
 *   vatClassOf(line, kind)                       the VAT class of a priced line: the article's own, else its family's
 */
const { toCents, roundMoney } = require('../../../shared/money');
const { extraLineKey } = require('../../pricing/utils/pricing/storedLines');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { VAT_CLASSES } = require('../../pricing/utils/pricing/vat/settingsSchema');
const { isDepartureChargeRow } = require('../../reservations/utils/departureChargeLines');

const database = () => require('../../../database');

const KINDS = {
  option: { table: 'reservation_options', label: 'SELECT ro.*, o.title AS label FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND ro.lineId = ?' },
  resource: { table: 'reservation_resources', label: 'SELECT rr.*, r.name AS label FROM reservation_resources rr JOIN resources r ON r.id = rr.resourceId WHERE rr.reservationId = ? AND rr.lineId = ?' },
  custom: { table: 'reservation_custom_options', label: 'SELECT rco.*, rco.description AS label FROM reservation_custom_options rco WHERE rco.reservationId = ? AND rco.lineId = ?' },
};

const MOMENT_TEXT = Object.freeze({ plan: 'à l’acompte et au solde', platform: 'dans le prix plateforme', arrival: 'à payer à l’arrivée', departure: 'à payer au départ' });

function lineIds(reservationId) {
  const db = database();
  const ids = new Set();
  for (const [kind, { table }] of Object.entries(KINDS)) {
    for (const row of db.prepare(`SELECT lineId FROM ${table} WHERE reservationId = ?`).all(Number(reservationId))) ids.add(`${kind}:${row.lineId}`);
  }
  return ids;
}

function stampNewLines(reservationId, before, {
  source, collectAt, soldAt, orderRef = null, noAllowance = new Set(),
}) {
  const db = database();
  const added = [];
  for (const [kind, { table, label }] of Object.entries(KINDS)) {
    for (const row of db.prepare(`SELECT lineId FROM ${table} WHERE reservationId = ?`).all(Number(reservationId))) {
      if (before.has(`${kind}:${row.lineId}`)) continue;
      db.prepare(`UPDATE ${table} SET source = ?, collectAt = ?, collectAtDefault = ?, soldAt = ? WHERE lineId = ?`).run(source, collectAt, collectAt, soldAt, row.lineId);
      if (orderRef) db.prepare(`UPDATE ${table} SET orderRef = ? WHERE lineId = ?`).run(`${orderRef}:${added.length + 1}`, row.lineId);
      // Rule 26 — a line sold after the stay was sold keeps what it consumed and no more: one that took none stores it, so removing an earlier line, which gives
      // its units back for FUTURE sales, never lets a standing line take them at the next save (D5). A line sold with its units already in place (rule 92) is the same case.
      if (kind === 'option' || noAllowance.has(Number(row.lineId))) db.prepare(`UPDATE ${table} SET allowanceUsed = COALESCE(allowanceUsed, ?) WHERE lineId = ?`).run(JSON.stringify({ freeUnits: 0, amount: 0 }), row.lineId);
      const named = db.prepare(label).get(Number(reservationId), row.lineId);
      added.push({ kind, lineId: row.lineId, label: named ? String(named.label) : '' });
    }
  }
  return added;
}

// Rule 18 — what the arrival SAS sold is a sale of source `sas`, collected at arrival. A re-run changes the SAS's own lines in place and appends the new ones
// (rule 14, reopen-completed-sas rule 4): on a reopened SAS the lines not yet stamped are the ones this run appended, they carry `addedOnReopen` and their
// labels come back for the journal.
function stampSasLines(reservationId, soldAt, { reopened = false } = {}) {
  const db = database();
  const appended = [];
  for (const [table, label] of [['reservation_options', '(SELECT title FROM options WHERE id = t.optionId)'], ['reservation_custom_options', 't.description']]) {
    if (reopened) {
      for (const row of db.prepare(`SELECT t.rowid AS rid, ${label} AS label FROM ${table} t WHERE t.reservationId = ? AND COALESCE(t.sasArrivalOrigin, 0) = 1 AND t.soldAt IS NULL`).all(Number(reservationId))) {
        db.prepare(`UPDATE ${table} SET addedOnReopen = 1 WHERE rowid = ?`).run(row.rid);
        appended.push(String(row.label || 'Prestation'));
      }
    }
    db.prepare(`UPDATE ${table} SET source = 'sas', collectAt = COALESCE(collectAt, 'arrival'), collectAtDefault = COALESCE(collectAtDefault, 'arrival'),
      soldAt = COALESCE(soldAt, ?) WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1`).run(soldAt, Number(reservationId));
  }
  return appended;
}

// Rule 17 — what a platform intake wrote and left without a moment is declared now: inside the platform price (`platform`) or collected on
// arrival (`arrival`), from the routing flag the intake set. A sale made later is never a platform line (its moment is the clock's).
function stampIntakeLines(reservationId, platform, soldAt) {
  const { saleChannel } = require('../utils/saleChannel');
  if (!saleChannel(platform).platformSale) return;
  const db = database();
  for (const table of ['reservation_options', 'reservation_custom_options', 'reservation_resources']) {
    db.prepare(`UPDATE ${table} SET source = 'intake', collectAt = CASE WHEN inComplement = 1 THEN 'arrival' ELSE 'platform' END,
      collectAtDefault = CASE WHEN inComplement = 1 THEN 'arrival' ELSE 'platform' END, soldAt = COALESCE(soldAt, ?)
      WHERE reservationId = ? AND collectAt IS NULL`).run(soldAt, Number(reservationId));
  }
}

// Rule 85: the key the engine gives a stored line — the legacy key for an article's first line, its `lineRef` for a later sale.
function storedLineKey(db, table, reservationId, lineId) {
  const field = table === 'reservation_options' ? 'optionId' : 'resourceId';
  const rows = db.prepare(`SELECT lineId, ${field} FROM ${table} WHERE reservationId = ?`).all(reservationId);
  const entry = keyLines(table, rows).find((e) => Number(e.row.lineId) === lineId);
  return entry ? entry.key : null;
}

// The key a stored line is named by in the stay's notes and allocations: the article's legacy key for its first line, `line:<table>:<id>` for a later one (rule 85).
function keyOfLine(reservationId, kind, lineId) {
  // A custom line has no article: it is named by its label (`extraLineKey`), the key the engine and `lineFacts` give it.
  if (kind === 'custom') {
    const row = database().prepare('SELECT description FROM reservation_custom_options WHERE reservationId = ? AND lineId = ?').get(Number(reservationId), Number(lineId));
    return row ? extraLineKey({ isCustom: true, description: row.description }) : null;
  }
  return storedLineKey(database(), KINDS[kind].table, Number(reservationId), Number(lineId));
}

// Rule 29 (shop card path) — a settled note before the arrival: the lines the arrival complement carries, paid by the card, named by key. The note is the
// register's own (`parseNotes`, `nextNoteId`); the engine reads it net (rules 21, 31) and the allocations follow it (rule 74).
function writeCardNote(reservationId, { items }) {
  const db = database();
  const { parseNotes, nextNoteId, buildMidStayLine } = require('../../reservations/utils/midStayExtras');
  const row = db.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(Number(reservationId));
  const lines = items.map((item) => {
    const { source, ...line } = buildMidStayLine({ label: item.label, unitPrice: item.amount, amount: item.amount, key: item.key });
    return line;
  });
  const notes = parseNotes(row && row.midStaySettledNotes);
  // `beforeArrival` (pricing-components rule 102): the arrival baseline laid once the stay starts keeps netting this money out of the arrival complement.
  const note = {
    id: nextNoteId(notes), paidDate: require('../../../shared/localDate').localIsoDate(require('../../reservations/models/stayClockModel').gestureNow()), paidCash: 0, total: roundMoney(lines.reduce((sum, line) => sum + Number(line.amount || 0), 0)), lines, beforeArrival: true,
  };
  db.prepare("UPDATE reservations SET midStaySettledNotes = ?, updatedAt = datetime('now') WHERE id = ?").run(JSON.stringify([...notes, note]), Number(reservationId));
  return note;
}

function findLine(reservationId, ref) {
  const match = /^(option|resource|custom):([1-9]\d*)$/.exec(String(ref));
  if (!match) return null;
  const db = database();
  const row = db.prepare(KINDS[match[1]].label).get(Number(reservationId), Number(match[2]));
  // Rule 90.2: a departure charge is the departure SAS's, never a line a request moves, offers or removes.
  if (!row || isDepartureChargeRow(row)) return null;
  const { create } = require('../../reservations/ports/stayRepository');
  const key = match[1] === 'custom' ? extraLineKey({ isCustom: true, description: row.description }) : storedLineKey(db, KINDS[match[1]].table, Number(reservationId), Number(match[2]));
  const fact = create(db).lineFacts(reservationId)[key] || {};
  return {
    kind: match[1], table: KINDS[match[1]].table, lineId: Number(match[2]), key, label: String(row.label || 'Prestation'), row,
    totalCents: toCents(match[1] === 'custom' ? row.amount : row.totalPrice), offered: Number(row.offered || 0) === 1,
    settledCents: Number(fact.settledCents || 0), collectAt: row.collectAt || null, collectAtDefault: row.collectAtDefault || null,
    // Loop t5 S5-4 — what the notes paid on the line, gross: an offered paid line carries no allocation any more, but its money is still the note's.
    paidCents: require('../../payments/utils/paidLineJudgment').notesOnKey(db, reservationId, key),
  };
}

function momentRefusal(reservationId, line, to, moments) {
  if (!moments.includes(to)) return { status: 400, body: { error: 'Moment inconnu.', code: 'INVALID_MOMENT' } };
  // Loop t5 S5-5 — a paid line keeps its moment once offered too (the detail shows it none): its money stays where the note put it.
  if (line.settledCents > 0 || line.paidCents > 0) return { status: 409, body: { error: 'Ligne déjà payée : son moment est figé.', code: 'LINE_PAID' } };
  const stay = database().prepare('SELECT complementPaid, complementPaidCash, endOfStayComplementPaid, endOfStayComplementPaidCash FROM reservations WHERE id = ?').get(Number(reservationId));
  if (!stay) return { status: 404, body: { error: 'Réservation introuvable', code: 'RESERVATION_NOT_FOUND' } };
  const arrivalCollected = Number(stay.complementPaid || 0) === 1 || Number(stay.complementPaidCash || 0) === 1;
  const departureCollected = Number(stay.endOfStayComplementPaid || 0) === 1 || Number(stay.endOfStayComplementPaidCash || 0) === 1;
  // Rule 37 — the money already collected names the line: a line whose own moment was collected is paid, whichever way the money was filed.
  const own = line.collectAt || (Number((line.row && line.row.inComplement) || 0) === 1 ? 'arrival' : null);
  if (!line.offered && ((own === 'arrival' && arrivalCollected) || (own === 'departure' && departureCollected))) {
    return { status: 409, body: { error: 'Ligne déjà payée : son moment est figé.', code: 'LINE_PAID' } };
  }
  const unavailable = (to === 'platform' || to === 'plan')
    || (to === 'arrival' && arrivalCollected)
    || (to === 'departure' && departureCollected);
  if (unavailable && to !== line.collectAt) return { status: 409, body: { error: 'Ce moment n’est plus possible pour ce séjour.', code: 'MOMENT_NOT_AVAILABLE' } };
  return null;
}

// The arrival baseline (`{ lineKey → TTC }`) says which part of a line was sold at arrival: what exceeds it is paid at departure (rule 20).
function moveLine(reservationId, line, to, { started = true } = {}) {
  if ((line.collectAt || null) === to) return null;
  const db = database();
  const reservations = require('../../reservations/models/reservationsModel');
  // Rule 95 — only a started stay carries a baseline: before the arrival the line's routing (`inComplement`) is the whole move.
  if (started) {
    const baseline = JSON.parse(reservations.peekArrivalExtrasBaseline(Number(reservationId)) || '{}');
    // What the engine weighs the line at against the baseline: its amount net of its own discount (rule 39) — the gross would leave a discounted
    // line below the floor it was just given, and the move would be refused as a reduction.
    const total = Math.max(0, line.totalCents - Number((line.row && line.row.discountCents) || 0)) / 100;
    if (to === 'departure') baseline[line.key] = Math.max(0, roundMoney((baseline[line.key] || 0) - total));
    else if (to === 'arrival') baseline[line.key] = roundMoney((baseline[line.key] || 0) + total);
    db.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?").run(JSON.stringify(baseline), Number(reservationId));
  }
  const was = line.collectAt || 'arrival';
  // A line moved to the arrival is routed into the arrival complement, as a new line of a stay not started is (rule 19): the moment the line
  // says and the bucket that collects it are one (rule 31). A line sent to the departure keeps its routing: the baseline carves it out.
  if (to === 'arrival') db.prepare(`UPDATE ${line.table} SET collectAt = ?, inComplement = 1 WHERE lineId = ?`).run(to, line.lineId);
  else db.prepare(`UPDATE ${line.table} SET collectAt = ? WHERE lineId = ?`).run(to, line.lineId);
  const origin = (moment) => (moment === (line.collectAtDefault || was) ? 'horloge' : 'opérateur');
  return {
    fromLabel: `${MOMENT_TEXT[was]} (${origin(was)})`,
    toLabel: `${MOMENT_TEXT[to]} (${to === line.collectAtDefault ? 'horloge' : 'opérateur'})`,
  };
}

function lowerLine(reservationId, line, wants) {
  const db = database();
  const { storedBody } = require('../../reservations/utils/stayOrderLines');
  const body = storedBody(reservationId);
  if (!body) return { error: { status: 404, body: { error: 'Réservation introuvable', code: 'RESERVATION_NOT_FOUND' } } };
  let text = '';
  let discountCents = null;
  if (wants.discount !== undefined) {
    const { percent, amount } = wants.discount || {};
    // Rule 127: only `null` / `{ amount: 0 }` remove a discount; an object of another shape (`{ type, value }`) is refused, never read as « 0 ».
    const d = wants.discount;
    const isAmount = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
    const plain = d !== null && typeof d === 'object' && !Array.isArray(d);
    if (d !== null && !(plain && (d.amount != null ? isAmount(d.amount) : d.percent != null && isAmount(d.percent)))) {
      return { error: { status: 400, body: { error: 'Remise invalide.', code: 'INVALID_DISCOUNT' } } };
    }
    const gross = line.totalCents;
    const wanted = amount != null ? toCents(amount) : Math.round((gross * Math.max(0, Math.min(100, Number(percent) || 0))) / 100);
    if (!(wanted >= 0)) return { error: { status: 400, body: { error: 'Remise invalide.', code: 'INVALID_DISCOUNT' } } };
    const cents = Math.min(wanted, gross);
    body.lineDiscounts = { [line.key]: cents };
    discountCents = cents;
    text = cents ? `remise de ${(cents / 100).toFixed(2).replace('.', ',')} €` : 'remise retirée';
  }
  if (wants.offered !== undefined) {
    const offered = Boolean(wants.offered);
    // Rule 85: « offert » is the line's own — an article sold twice offers the one line the operator named.
    if (line.kind === 'option') {
      body.options = body.options.map((o) => (Number(o.lineId) === line.lineId ? { ...o, offered } : o));
      const named = new Set(body.options.map((o) => Number(o.optionId)));
      body.offeredOptionIds = [...new Set([
        ...(body.offeredOptionIds || []).map(Number).filter((id) => !named.has(id)),
        ...body.options.filter((o) => o.offered).map((o) => Number(o.optionId)),
      ])];
    } else if (line.kind === 'resource') {
      body.resources = body.resources.map((r) => (Number(r.lineId) === line.lineId ? { ...r, offered } : r));
    } else {
      body.customOptions = body.customOptions.map((c) => (Number(c.customOptionId) === Number(line.row.id) ? { ...c, offered } : c));
    }
    text = `${text ? `${text}, ` : ''}${offered ? 'offerte' : 'refacturée'}`;
  }
  return { body, text, paidLine: line.settledCents > 0, discountCents };
}

// The fiche's body without the one line the operator removes: an article sold twice loses the line named, never the other (rule 85).
function withoutLine(body, line) {
  if (line.kind === 'option') {
    // Only the removed line's article leaves the offered list, and only when no other line of it is left: an offered line the body does not
    // name (an automatic one) stays offered (end-review V-5: removing a line billed an older offered arrival line again, refused as « unoffered »).
    const options = body.options.filter((o) => Number(o.lineId) !== line.lineId);
    const article = Number(line.row.optionId);
    const articleLeft = options.some((o) => Number(o.optionId) === article);
    return { ...body, options, offeredOptionIds: (body.offeredOptionIds || []).map(Number).filter((id) => articleLeft || id !== article) };
  }
  if (line.kind === 'resource') return { ...body, resources: body.resources.filter((r) => Number(r.lineId) !== line.lineId) };
  return { ...body, customOptions: body.customOptions.filter((c) => Number(c.customOptionId) !== Number(line.row.id)) };
}

// A custom line sold with a count keeps it (the fiche's body carries no count for a custom line). `added` is in the order the sale wrote the lines.
function stampCustomQuantities(reservationId, added, requests) {
  const customs = added.filter((line) => line.kind === 'custom');
  const db = database();
  const columns = new Set(db.prepare('PRAGMA table_info(reservation_custom_options)').all().map((c) => c.name));
  customs.forEach((line, index) => {
    const request = requests[index];
    if (columns.has('quantity') && request && request.quantity > 1) db.prepare('UPDATE reservation_custom_options SET quantity = ? WHERE reservationId = ? AND lineId = ?').run(request.quantity, Number(reservationId), line.lineId);
    // Loop t2 N-6 — the seller's stable key of the line.
    if (columns.has('fulfilmentRef') && request && request.fulfilmentRef) db.prepare('UPDATE reservation_custom_options SET fulfilmentRef = ? WHERE reservationId = ? AND lineId = ?').run(request.fulfilmentRef, Number(reservationId), line.lineId);
  });
}

// Once the save went through, the line keeps its own discount as a stored fact (rule 39).
function storeDiscount(line, cents, { arrivalOpen = false } = {}) {
  if (cents == null) return;
  database().prepare(`UPDATE ${line.table} SET discountCents = ? WHERE lineId = ?`).run(cents, line.lineId);
  fitArrivalBaseline(line, cents, arrivalOpen);
}

// Loop t3, T3-8 — an arrival line discounted where the door can still change it (an open arrival, a collected complement) is held in the
// baseline at what it is now worth, as the engine weighs it: left at its gross, every later save of the started stay reads it as reduced.
// Loop t4, D4-1 — both ways: a discount reduced or removed gives the money back where the discount took it. A line wholly at the arrival
// (its baseline at least its worth before the change) takes it back there; a line that already had money at the departure keeps its
// baseline, and the departure takes it back. Left at the old net, the arrival collected the line whole and the departure billed the
// given-back part a second time.
function fitArrivalBaseline(line, cents, arrivalOpen) {
  if (line.collectAt !== 'arrival') return;
  const db = database();
  const row = db.prepare('SELECT arrivalExtrasBaseline FROM reservations WHERE id = ?').get(Number(line.row && line.row.reservationId));
  const baseline = row && row.arrivalExtrasBaseline ? JSON.parse(row.arrivalExtrasBaseline) : null;
  if (!baseline || baseline[line.key] == null) return;
  const held = Number(baseline[line.key]);
  const worth = roundMoney(Math.max(0, line.totalCents - Number(cents || 0)) / 100);
  const before = roundMoney(Math.max(0, line.totalCents - Number((line.row && line.row.discountCents) || 0)) / 100);
  // Loop t4 S4-6 — the arrival takes the given-back money only while it is open: once validated or its complement collected, the restate
  // carved it out to the departure, and a raised baseline would let the next save drop it from there. Loop t5 D5-1 — « open » is the stay
  // clock's one judge at the gesture's `now` (`extraSale.arrivalOpenAt`), given by the caller: a kept false start (a baseline stored, unticked
  // before the check-in hour) is not open either, its restate already routed the given-back money to the departure.
  const fitted = worth < held ? worth : (held >= before && arrivalOpen ? Math.max(held, worth) : held);
  if (fitted === held) return;
  baseline[line.key] = fitted;
  db.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?").run(JSON.stringify(baseline), Number(line.row.reservationId));
}

// What the stay owes back for lowered lines, still open (the sale service compares it before and after a confirmed lowering).
function openLoweredCents(reservationId) {
  return Number(database().prepare("SELECT COALESCE(SUM(amountCents), 0) AS cents FROM refund_obligations WHERE reservationId = ? AND origin = 'lineLowered' AND status = 'open'")
    .get(Number(reservationId)).cents);
}

function vatClassOf(line, kind) {
  const db = database();
  const own = kind === 'option' && line.optionId != null
    ? db.prepare('SELECT vatClass FROM options WHERE id = ?').get(Number(line.optionId))
    : kind === 'resource' && line.resourceId != null ? db.prepare('SELECT vatClass FROM resources WHERE id = ?').get(Number(line.resourceId)) : null;
  if (own && VAT_CLASSES.includes(own.vatClass)) return own.vatClass;
  return kind === 'resource' ? 'resources' : 'options';
}

module.exports = {
  lineIds, stampNewLines, stampSasLines, stampIntakeLines, findLine, momentRefusal, moveLine, lowerLine, storeDiscount, openLoweredCents, vatClassOf,
  withoutLine, stampCustomQuantities, keyOfLine, writeCardNote,
};
