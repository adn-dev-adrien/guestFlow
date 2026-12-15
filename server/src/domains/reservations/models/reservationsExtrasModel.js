/**
 * Arrival extras baseline, mid-stay notes and the complement allocation / adjustment.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const paymentsPort = require('../ports/payments');
const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { buildExtrasBaseline, arrivalBaselineOf, mergeMidStayIntoDetail, parseBaseline, extraLineKey, buildMidStayLine, parseNotes, nextNoteId, MID_STAY_SOURCE, notePaidOnlineReason } = require('../../pricing/utils/midStayExtras');
const { buildEditLock } = require('../utils/midStayExtrasWindow');
const { notDepartureCharge } = require('../utils/departureChargeLines');
const { typedCountOf } = require('../utils/typedCounts');
const { splitComplementByPoste, allocateComplementAdjustment } = require('../utils/complementAllocation');
const stayClockModel = require('./stayClockModel');
const { hasLineId } = require('../utils/lineRowTarget');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { historyMoney } = require('../utils/arrivalPaymentHistoryText');
const { arrivalComplementDetailFromReservation, midStayError, parseDetailLines } = require('./reservationsModelShared');

function build(ctx) {
  const { HAS_ARRIVAL_EXTRAS_BASELINE, HAS_COMPLEMENT_ALLOCATION, HAS_COMPLEMENT_OVERRIDES, HAS_MID_STAY_NOTES, arrivalExtrasBaselineIsDue, database, model, persistComplementDeferred, writeEndOfStayDetail } = ctx;

  return {
    // ── Prestations vendues en cours de séjour ────────────────────────────────
    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md. The baseline is the extras as they stood
    // when the stay started; everything above it is sold mid-stay and billed in the end-of-stay
    // complement. Read straight from the child tables so it reflects the state BEFORE the save that
    // triggers the capture.

    // Extra lines in the shape `midStayExtras` keys them by (custom lines carry their label).
    readExtraLines(reservationId) {
      const lineId = (table) => (hasLineId(database, table) ? 'lineId, ' : '');
      // The moment a line is collected (pricing-components rule 20): a line sold for the departure is not an arrival line (end-review V-5).
      const columnsOf = (table) => new Set(database.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
      const moment = (table) => (columnsOf(table).has('collectAt') ? ', collectAt' : '');
      // A line's own discount (pricing-components rule 39) is weighed as the engine weighs it: the line nets it (loop t3, T3-8). The stored
      // amount is the gross; a baseline laid from it would hold a discounted line above what it is worth, and every later save would read
      // it as reduced (ARRIVAL_EXTRAS_FROZEN).
      const discount = (table) => (columnsOf(table).has('discountCents') ? ', discountCents' : '');
      const net = (amount, row) => Math.max(0, round2(Number(amount || 0) - Number(row.discountCents || 0) / 100));
      const options = database.prepare(`SELECT ${lineId('reservation_options')}optionId, totalPrice, offered${moment('reservation_options')}${discount('reservation_options')} FROM reservation_options WHERE reservationId = ?`).all(reservationId);
      const resources = database.prepare(`SELECT ${lineId('reservation_resources')}resourceId, totalPrice, offered${moment('reservation_resources')}${discount('reservation_resources')} FROM reservation_resources WHERE reservationId = ?`).all(reservationId);
      const customs = database.prepare(`SELECT id, description, amount, offered${moment('reservation_custom_options')}${discount('reservation_custom_options')} FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).all(reservationId);
      // Rule 85: a later sale of an article is a line of its own (`lineId` + `lineKey`); the article's first line keeps the legacy key.
      const identified = (table, rows, make) => keyLines(table, rows).map(({ row, key }) => ({
        ...make(row), ...(row.lineId != null ? { lineId: Number(row.lineId) } : {}), ...(key.startsWith('line:') ? { lineKey: key } : {}),
      }));
      const collectAt = (row) => (row.collectAt ? { collectAt: row.collectAt } : {});
      return [
        ...identified('reservation_options', options, (o) => ({ optionId: Number(o.optionId), totalPrice: net(o.totalPrice, o), offered: Number(o.offered || 0), ...collectAt(o) })),
        ...identified('reservation_resources', resources, (r) => ({ resourceId: Number(r.resourceId), totalPrice: net(r.totalPrice, r), offered: Number(r.offered || 0), ...collectAt(r) })),
        // A custom line stores its ORIGINAL amount; an offered one is worth 0 like in the engine.
        ...customs.map((c) => ({
          isCustom: true,
          customOptionId: Number(c.id),
          title: c.description,
          totalPrice: Number(c.offered || 0) === 1 ? 0 : net(c.amount, c),
          offered: Number(c.offered || 0),
          ...collectAt(c),
        })),
      ];
    },
    // specs/sas/mid-stay-extras-on-locked-fiche.md rule 8 — the « Forcer en complément » routing as stored,
    // so a save inside the window can carry it back untouched whatever the payload says.
    // specs/reservations/reservation-save-keeps-pricing.md rule 19 — and the custom lines' contribs, carried by every priced save.
    // Pricing-components rule 85 (loop t9 B9-5) — a stay may hold several lines of one article (a solde line paid, the same article sold again
    // at the arrival): the routing is stored per LINE (`optionLines` / `resourceLines`, by `lineId`), and the per-article maps are only the
    // fallback of a body line that carries no `lineId`.
    getStoredRouting(reservationId) {
      const flag = (r) => Number(r.inComplement || 0);
      const optionRows = database.prepare('SELECT optionId AS id, lineId, COALESCE(inComplement, 0) AS inComplement FROM reservation_options WHERE reservationId = ?')
        .all(reservationId);
      const resourceRows = database.prepare('SELECT resourceId AS id, lineId, COALESCE(inComplement, 0) AS inComplement FROM reservation_resources WHERE reservationId = ?')
        .all(reservationId);
      const byLine = (rows) => new Map(rows.filter((r) => r.lineId != null).map((r) => [Number(r.lineId), flag(r)]));
      return {
        options: new Map(optionRows.map((r) => [Number(r.id), flag(r)])),
        resources: new Map(resourceRows.map((r) => [Number(r.id), flag(r)])),
        optionLines: byLine(optionRows),
        resourceLines: byLine(resourceRows),
        customs: database.prepare(`SELECT id, description, COALESCE(inComplement, 0) AS inComplement, acompteContribTtc, soldeContribTtc FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)} ORDER BY sortOrder, id`)
          .all(reservationId).map((r) => ({
            id: Number(r.id), description: r.description, inComplement: flag(r), acompteContribTtc: r.acompteContribTtc, soldeContribTtc: r.soldeContribTtc,
          })),
      };
    },
    // specs/sas/mid-stay-extras-on-locked-fiche.md rule 13 — the ready-to-render lock of a fiche: is it
    // locked, may its extras still be edited, and the floor of every line sold at arrival.
    getEditLock(reservationId, { today, nowTime, now = null }) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      const lines = model.readExtraLinesWithQuantity(reservationId);
      // A locked fiche has started: with no baseline captured yet, what it carries now IS what was sold
      // at arrival, exactly what the next save will pin.
      const baseline = model.getArrivalExtrasBaseline(reservationId) || JSON.stringify(arrivalBaselineOf(lines, row.midStaySettledNotes));
      // Rule 102 — the lock the fiche shows is the stay clock's, the one the save and the sale read.
      const at = now || (nowTime ? new Date(`${today}T${nowTime}:00`) : null);
      let phase = null;
      try {
        phase = at && !Number.isNaN(at.getTime()) ? stayClockModel.create(database).phaseForReservation(row.id, at) : null;
      } catch (err) {
        if (err.code !== 'STAY_CLOCK_INVALID') throw err;
      }
      // Rule 123 (loop t11 S11-1) — a free line the stay's claims name keeps its label whatever the window: the fiche greys it.
      const paidKeys = new Set(paymentsPort.paidLineJudgment.paidCustomKeys(row));
      const paidCustomOptionIds = lines.filter((line) => line.isCustom && paidKeys.has(extraLineKey(line))).map((line) => Number(line.customOptionId));
      return { ...buildEditLock(row, today, baseline, lines, nowTime, phase ? phase.started : null), paidCustomOptionIds };
    },
    // `readExtraLines` plus the units of each line — what the arrival floors of a locked fiche count
    // (specs/sas/mid-stay-extras-on-locked-fiche.md rules 6 and 13). A custom line is one unit.
    readExtraLinesWithQuantity(reservationId) {
      // Rule 85: the units of each stored LINE (`lineId`), the article's first line when a schema predates it.
      const quantities = (table, idColumn) => {
        const byLine = hasLineId(database, table);
        const units = new Map();
        for (const row of database.prepare(`SELECT ${byLine ? 'lineId, ' : ''}${idColumn} AS id, quantity FROM ${table} WHERE reservationId = ?`).all(reservationId)) {
          const key = byLine ? `line:${row.lineId}` : `article:${row.id}`;
          units.set(key, Number(row.quantity || 0));
        }
        return { units, byLine, get: (line, id) => units.get(line.lineId != null && byLine ? `line:${line.lineId}` : `article:${id}`) };
      };
      const optionUnits = quantities('reservation_options', 'optionId');
      // What the fiche's field shows for a non-card line, so a floor can speak its unit
      // (specs/options/non-card-option-served-persons.md rule 17). No count for any other price type.
      const stay = database.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(reservationId);
      const optionLid = hasLineId(database, 'reservation_options') ? 'ro.lineId, ' : '';
      const lineSlot = (row) => (row.lineId != null ? `line:${row.lineId}` : `article:${row.optionId}`);
      const optionCounts = new Map(database.prepare(`
        SELECT ${optionLid}ro.optionId, ro.billedUnits, ro.priceType FROM reservation_options ro
        JOIN options o ON o.id = ro.optionId
        WHERE ro.reservationId = ? AND COALESCE(o.showsPlanningCard, 0) = 0
      `).all(reservationId).map((row) => [lineSlot(row), typedCountOf(row, stay)]));
      // specs/options/non-card-option-served-persons.md rule 37 (audit R22-6, 2026-11-05) — an offered planning-card line bills
      // 0 €: only the persons it stored can say what was sold. NULL follows the party and is never compared.
      for (const row of database.prepare(`
        SELECT ${optionLid}ro.optionId, ro.cardPersons FROM reservation_options ro
        JOIN options o ON o.id = ro.optionId
        WHERE ro.reservationId = ? AND COALESCE(o.showsPlanningCard, 0) = 1 AND COALESCE(ro.offered, 0) = 1 AND ro.cardPersons IS NOT NULL
      `).all(reservationId)) optionCounts.set(lineSlot(row), Number(row.cardPersons));
      const optionOccurrences = new Map(database.prepare(`SELECT ${optionLid.replace(/ro\./g, '')}optionId, cardOccurrences FROM reservation_options WHERE reservationId = ?`)
        .all(reservationId).map((row) => {
          let list = [];
          try { list = row.cardOccurrences ? JSON.parse(row.cardOccurrences) : []; } catch { list = []; }
          return [lineSlot(row), (Array.isArray(list) ? list : []).map((o) => ({ date: o.date, time: o.time }))];
        }));
      const resourceUnits = quantities('reservation_resources', 'resourceId');
      const hourlyResources = new Set(database.prepare(
        "SELECT id FROM resources WHERE priceType = 'per_hour' OR COALESCE(isComplex, 0) = 1",
      ).all().map((row) => Number(row.id)));
      return model.readExtraLines(reservationId).map((line) => {
        if (line.optionId != null) {
          const slot = lineSlot(line);
          return { ...line, quantity: optionUnits.get(line, line.optionId), occurrences: optionOccurrences.get(slot), typedCount: optionCounts.get(slot) };
        }
        if (line.resourceId != null) {
          return { ...line, quantity: resourceUnits.get(line, line.resourceId), hourly: hourlyResources.has(line.resourceId) };
        }
        return { ...line, quantity: 1 };
      });
    },
    // The baseline the ENGINE should use right now. It is captured lazily, on the first save at/after
    // `startDate`, so a stay that started but was never re-saved has none yet — and the live preview
    // would then show a mid-stay sale as nothing at all. Synthesize the very baseline the next save
    // WOULD store (the extras currently stored), so the preview matches the post-save reality
    // without the read path ever writing (specs/sas/mid-stay-notes.md §4.1).
    resolveArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.arrivalExtrasBaseline) return row.arrivalExtrasBaseline;
      if (!arrivalExtrasBaselineIsDue(row)) return null;
      return JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
    },
    // Pricing-components rule 103 — the one judge of « does a sale taken now go to the departure? »: the engine carves the extras above a
    // baseline out to the end-of-stay complement whenever `resolveArrivalExtrasBaseline` answers one — a stored baseline, or one due (the
    // stay clock has started, or the arrival complement is collected and closed). The sale's moment, its stamp, the moves and the sale
    // detail read this same answer, so the label and the bucket the money lands in are never two clocks. Read at the gesture's `now`.
    extrasCarvedOut(reservationId) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return false;
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) {
        const phase = stayClockModel.create(database).phaseForReservation(row.id, stayClockModel.gestureNow());
        return Boolean(phase && phase.started);
      }
      return Boolean(row.arrivalExtrasBaseline) || arrivalExtrasBaselineIsDue(row);
    },
    // No baseline, and none due: what is sold now joins the ordinary balance (specs/sas/mid-stay-notes.md rule 23).
    arrivalBaselineNotDue(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return false;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      return Boolean(row) && !row.arrivalExtrasBaseline && !arrivalExtrasBaselineIsDue(row);
    },
    getArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT arrivalExtrasBaseline FROM reservations WHERE id = ?').get(reservationId);
      return (row && row.arrivalExtrasBaseline) || null;
    },
    // Capture the baseline once, from the CURRENT lines, when the stay has started. Idempotent: an
    // already-captured baseline is never overwritten (that would swallow the mid-stay sales).
    captureArrivalExtrasBaselineIfDue(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.arrivalExtrasBaseline) return row.arrivalExtrasBaseline;
      if (!arrivalExtrasBaselineIsDue(row)) return null;
      const baseline = JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(baseline, reservationId);
      return baseline;
    },
    // Same capture, without the date gate: the arrival SAS IS the moment the stay starts (it marks the
    // check-in done), so a check-in that sells a prestation on an already-collected complement needs
    // the pre-sale state pinned right now — else the sale would have no baseline to stand above and
    // its money would never reach the end-of-stay complement
    // (specs/sas/sas-breakfast-and-catering-upsell.md §3.4). Idempotent: an existing baseline is kept.
    // What `captureArrivalExtrasBaseline` would store, without writing it: the stored baseline, else the
    // one the extras carried now would pin.
    peekArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      return row.arrivalExtrasBaseline || JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
    },
    captureArrivalExtrasBaseline(reservationId) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return null;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.arrivalExtrasBaseline) return row.arrivalExtrasBaseline;
      const baseline = JSON.stringify(arrivalBaselineOf(model.readExtraLines(reservationId), row.midStaySettledNotes));
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(baseline, reservationId);
      return baseline;
    },
    // Rule 102 (guest-app rule 110 a) — the keys of an open arrival complement (check-in hour passed, arrival not validated, complement not
    // collected) a gesture touched: each holds in the baseline what its arrival lines now hold (0 → the key goes), so a line removed at the
    // door leaves nothing behind and a line re-sold there is never read as a sale of the stay.
    rebaseArrivalExtrasKeys(reservationId, keys) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE || !keys || keys.length === 0) return;
      const row = database.prepare('SELECT arrivalExtrasBaseline, midStaySettledNotes FROM reservations WHERE id = ?').get(reservationId);
      if (!row || !row.arrivalExtrasBaseline) return;
      const baseline = parseBaseline(row.arrivalExtrasBaseline) || {};
      // A touched key's lines are its arrival's: the stamped ones, and the line this very write appended (its moment is stamped after it).
      const arrival = arrivalBaselineOf(model.readExtraLines(reservationId).filter((line) => line.collectAt !== 'departure'), row.midStaySettledNotes);
      for (const key of new Set(keys)) {
        if (Number(arrival[key] || 0) > 0) baseline[key] = arrival[key];
        else delete baseline[key];
      }
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(JSON.stringify(baseline), reservationId);
    },
    // Fold specific keys into the baseline at their CURRENT amount — used by the arrival SAS for the
    // lines it writes itself (§3.1 rule 4): they belong to the arrival complement by construction and
    // must never drift into the end-of-stay one, even when the SAS is re-run days later.
    addKeysToArrivalExtrasBaseline(reservationId, keys) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE || !keys || keys.length === 0) return;
      const stored = model.getArrivalExtrasBaseline(reservationId);
      if (!stored) return; // no baseline yet → the capture will include these lines anyway.
      const baseline = parseBaseline(stored) || {};
      const current = buildExtrasBaseline(model.readExtraLines(reservationId));
      let changed = false;
      for (const key of new Set(keys)) {
        const amount = Number(current[key] || 0);
        if (amount > 0 && Number(baseline[key] || 0) !== amount) { baseline[key] = amount; changed = true; }
      }
      if (!changed) return;
      database.prepare("UPDATE reservations SET arrivalExtrasBaseline = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(JSON.stringify(baseline), reservationId);
    },
    // ── Notes en séjour (specs/sas/mid-stay-notes.md) ─────────────────────────────
    // A note is ONE punctual collection during the stay. Settling MOVES stored amounts from the
    // end-of-stay remainder into the register, inside a single transaction: the invariant
    // « remainder + register = everything sold mid-stay » holds at every step, and no money is ever
    // re-priced here (the engine reconverges on the next save because remaining = midStay − settled).

    getMidStaySettledNotes(reservationId) {
      if (!HAS_MID_STAY_NOTES) return [];
      const row = database.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(reservationId);
      return parseNotes(row && row.midStaySettledNotes);
    },
    /**
     * @param {Array} items `[{ key, amount }]` — what the operator put on the note. Each amount is
     *        validated against the STORED remainder of its key (never against a recomputed price).
     * @param {boolean} cash « Caisse interne » → collected, but off the books.
     * @returns {object} the stored note.
     * @throws {Error} `code` = END_OF_STAY_SETTLED | NOTE_EMPTY | NOTE_AMOUNT_INVALID
     */
    settleMidStayNote(reservationId, { items = [], cash = false } = {}) {
      if (!HAS_MID_STAY_NOTES) throw midStayError('NOTE_EMPTY', 'Notes en séjour indisponibles.');
      const tx = database.transaction(() => {
        const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementPaid,
                                             endOfStayComplementPaidCash, midStaySettledNotes
                                        FROM reservations WHERE id = ?`).get(reservationId);
        if (!row) throw midStayError('NOTE_NOT_FOUND', 'Réservation introuvable.');
        if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) {
          throw midStayError('END_OF_STAY_SETTLED', 'Le complément de fin de séjour est déjà encaissé.');
        }
        const detail = parseDetailLines(row.endOfStayComplementDetail);
        const sasLines = detail.filter((l) => l.source !== MID_STAY_SOURCE);
        // Remaining lines per key, in stored order — an amount is consumed across them.
        const midByKey = new Map();
        for (const line of detail.filter((l) => l.source === MID_STAY_SOURCE)) {
          const key = line.key || extraLineKey(line);
          if (!midByKey.has(key)) midByKey.set(key, []);
          midByKey.get(key).push({ ...line, key });
        }

        const noteLines = [];
        for (const item of (items || [])) {
          const key = item && String(item.key || '');
          const asked = round2(item && item.amount);
          const lines = midByKey.get(key) || [];
          const remaining = round2(lines.reduce((s, l) => s + Number(l.amount || 0), 0));
          if (!key || asked <= 0) throw midStayError('NOTE_AMOUNT_INVALID', 'Montant de note invalide.');
          // 0.005 tolerance: the client's amount comes from the engine, rounded to the cent.
          if (asked > round2(remaining + 0.005)) {
            throw midStayError('NOTE_AMOUNT_INVALID', `Montant supérieur au reste à percevoir (${historyMoney(remaining)}).`);
          }
          let left = Math.min(asked, remaining);
          const taken = { label: lines[0].label, unitPrice: Number(lines[0].unitPrice || 0), amount: 0 };
          for (const line of lines) {
            if (left <= 0) break;
            const part = round2(Math.min(Number(line.amount || 0), left));
            taken.amount = round2(taken.amount + part);
            line.amount = round2(Number(line.amount || 0) - part);
            left = round2(left - part);
          }
          const { source, ...noteLine } = buildMidStayLine({ ...taken, key });
          noteLines.push(noteLine);
        }
        if (noteLines.length === 0) throw midStayError('NOTE_EMPTY', 'La note est vide.');

        // Partially consumed lines are rebuilt so their qty/unitPrice stay coherent with the amount.
        const nextMidLines = [];
        for (const lines of midByKey.values()) {
          for (const line of lines) {
            if (round2(line.amount) <= 0) continue;
            nextMidLines.push(buildMidStayLine({
              label: line.label, unitPrice: Number(line.unitPrice || 0), amount: line.amount, key: line.key,
            }));
          }
        }

        const notes = parseNotes(row.midStaySettledNotes);
        const note = {
          id: nextNoteId(notes),
          paidDate: localTodayIso(),
          paidCash: cash ? 1 : 0,
          total: round2(noteLines.reduce((s, l) => s + Number(l.amount || 0), 0)),
          lines: noteLines,
        };
        notes.push(note);
        writeEndOfStayDetail(reservationId, [...sasLines, ...nextMidLines], notes);
        return note;
      });
      return tx();
    },
    // Inverse move: the note's lines go back to « à percevoir », merged into the remainder line of
    // their key. Cancelling an encaissement never un-sells the prestations (§3.1 rule 3).
    cancelMidStayNote(reservationId, noteId) {
      if (!HAS_MID_STAY_NOTES) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
      const tx = database.transaction(() => {
        const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementPaid,
                                             endOfStayComplementPaidCash, midStaySettledNotes
                                        FROM reservations WHERE id = ?`).get(reservationId);
        if (!row) throw midStayError('NOTE_NOT_FOUND', 'Réservation introuvable.');
        if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) {
          throw midStayError('END_OF_STAY_SETTLED', 'Le complément de fin de séjour est déjà encaissé.');
        }
        const notes = parseNotes(row.midStaySettledNotes);
        const note = notes.find((n) => Number(n.id) === Number(noteId));
        if (!note) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
        // Loop t5 A5-1 (pricing-components rule 23) — money taken online (an app or shop card payment) is given back through the register,
        // never by deleting its note: the line would be asked again and the money recorded nowhere.
        if (notePaidOnlineReason(note)) throw midStayError('NOTE_PAID_ONLINE', notePaidOnlineReason(note));

        const detail = parseDetailLines(row.endOfStayComplementDetail);
        const sasLines = detail.filter((l) => l.source !== MID_STAY_SOURCE);
        const midByKey = new Map();
        for (const line of detail.filter((l) => l.source === MID_STAY_SOURCE)) {
          const key = line.key || extraLineKey(line);
          const prev = midByKey.get(key);
          midByKey.set(key, {
            label: (prev && prev.label) || line.label,
            unitPrice: Number((prev && prev.unitPrice) || line.unitPrice || 0),
            amount: round2((prev ? prev.amount : 0) + Number(line.amount || 0)),
            key,
          });
        }
        for (const line of (note.lines || [])) {
          const key = line.key || extraLineKey(line);
          const prev = midByKey.get(key);
          midByKey.set(key, {
            label: (prev && prev.label) || line.label,
            unitPrice: Number((prev && prev.unitPrice) || line.unitPrice || 0),
            amount: round2((prev ? prev.amount : 0) + Number(line.amount || 0)),
            key,
          });
        }
        const nextMidLines = [...midByKey.values()]
          .filter((l) => round2(l.amount) > 0)
          .map((l) => buildMidStayLine(l));

        writeEndOfStayDetail(
          reservationId,
          [...sasLines, ...nextMidLines],
          notes.filter((n) => Number(n.id) !== Number(noteId)),
        );
        return note;
      });
      return tx();
    },
    /**
     * specs/sas/adjustable-complement-amounts.md §3.4 — edit a note of the mid-stay register in place:
     * its amount, its payment date, its CB / caisse-interne mode.
     *
     * The bucket « durant le séjour » is not an amount but a register, so the adjustable unit is the
     * NOTE: `Σ notes` must keep matching what the card shows. Lowering a note therefore does not
     * destroy money — it hands it back to what is still to collect at check-out, exactly the move
     * « annuler la note » already makes. The prestations themselves are never un-sold (rule 26): to
     * really write the money off, the operator offers the line in the departure SAS.
     *
     * @throws {Error} `code` = NOTE_NOT_FOUND | NOTE_AMOUNT_INVALID | END_OF_STAY_SETTLED | NOTE_PAID_ONLINE (amount or means of a note paid online)
     */
    adjustMidStayNote(reservationId, { id, total, paidDate, cash } = {}) {
      if (!HAS_MID_STAY_NOTES) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
      const tx = database.transaction(() => {
        const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementPaid,
                                             endOfStayComplementPaidCash, midStaySettledNotes
                                        FROM reservations WHERE id = ?`).get(reservationId);
        if (!row) throw midStayError('NOTE_NOT_FOUND', 'Réservation introuvable.');
        if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) {
          throw midStayError('END_OF_STAY_SETTLED', 'Le complément de fin de séjour est déjà encaissé.');
        }
        const notes = parseNotes(row.midStaySettledNotes);
        const note = notes.find((n) => Number(n.id) === Number(id));
        if (!note) throw midStayError('NOTE_NOT_FOUND', 'Note introuvable.');
        // Loop t6 A6-2 (guest-app rule 113 a) — a note paid online keeps its amount and its means, as it is never put back to the departure:
        // lowering it asked the guest again for money he paid online, « Caisse interne » took card money off the books. Its date stays editable.
        const paidOnline = notePaidOnlineReason(note);
        const totalChanged = !(total === undefined || total === null || total === '') && round2(total) !== round2(note.total);
        const cashChanged = cash !== undefined && (cash ? 1 : 0) !== (Number(note.paidCash || 0) === 1 ? 1 : 0);
        if (paidOnline && (totalChanged || cashChanged)) throw midStayError('NOTE_PAID_ONLINE', paidOnline);

        if (paidDate !== undefined) note.paidDate = paidDate || note.paidDate;
        if (cash !== undefined) note.paidCash = cash ? 1 : 0;

        // Date / mode only: nothing moves between the note and the remainder.
        if (total === undefined || total === null || total === '') {
          writeEndOfStayDetail(reservationId, parseDetailLines(row.endOfStayComplementDetail), notes);
          return note;
        }

        const nextTotal = round2(total);
        if (!Number.isFinite(nextTotal) || nextTotal <= 0) {
          throw midStayError('NOTE_AMOUNT_INVALID', 'Montant de note invalide. Pour annuler l\'encaissement, supprimez la note.');
        }

        const detail = parseDetailLines(row.endOfStayComplementDetail);
        const sasLines = detail.filter((l) => l.source !== MID_STAY_SOURCE);
        // Remaining amount per key, aggregated — same shape `cancelMidStayNote` builds.
        const midByKey = new Map();
        const give = (line) => {
          const key = line.key || extraLineKey(line);
          const prev = midByKey.get(key);
          midByKey.set(key, {
            label: (prev && prev.label) || line.label,
            unitPrice: Number((prev && prev.unitPrice) || line.unitPrice || 0),
            amount: round2((prev ? prev.amount : 0) + Number(line.amount || 0)),
            key,
          });
        };
        for (const line of detail.filter((l) => l.source === MID_STAY_SOURCE)) give(line);
        // Hand the note's own lines back first: raising a note may legitimately re-take them.
        const noteKeys = [];
        for (const line of (note.lines || [])) {
          const key = line.key || extraLineKey(line);
          if (!noteKeys.includes(key)) noteKeys.push(key);
          give(line);
        }

        const available = round2(noteKeys.reduce((sum, key) => sum + Number((midByKey.get(key) || {}).amount || 0), 0));
        if (nextTotal > round2(available + 0.005)) {
          throw midStayError('NOTE_AMOUNT_INVALID', `Montant supérieur au reste à percevoir sur ces prestations (${historyMoney(available)}).`);
        }

        // Re-consume the new total over the note's own keys, in their original order.
        const noteLines = [];
        let left = nextTotal;
        for (const key of noteKeys) {
          if (left <= 0) break;
          const pool = midByKey.get(key);
          if (!pool || pool.amount <= 0) continue;
          const part = round2(Math.min(pool.amount, left));
          pool.amount = round2(pool.amount - part);
          left = round2(left - part);
          const { source, ...noteLine } = buildMidStayLine({ label: pool.label, unitPrice: pool.unitPrice, amount: part, key });
          noteLines.push(noteLine);
        }
        note.lines = noteLines;
        note.total = round2(noteLines.reduce((sum, l) => sum + Number(l.amount || 0), 0));

        const nextMidLines = [...midByKey.values()]
          .filter((l) => round2(l.amount) > 0)
          .map((l) => buildMidStayLine(l));
        writeEndOfStayDetail(reservationId, [...sasLines, ...nextMidLines], notes);
        return note;
      });
      return tx();
    },
    // specs/sas/defer-arrival-complement-to-checkout.md §3.3 rules 12-14 — the fiche writes the very same
    // marker the arrival SAS recap writes. One column, two entry points, last gesture wins.
    setComplementDeferredToCheckout(reservationId, deferred) {
      persistComplementDeferred(reservationId, deferred);
    },
    // specs/sas/adjustable-complement-amounts.md §3.3 rule 22 — re-run the single write point on the
    // CURRENT lines so the « Ajustement » line is rebuilt. Deliberately without `syncMidStayComplement`'s
    // « already collected » guard: adjusting an amount that was collected wrong is the main use case.
    applyEndOfStayAdjustment(reservationId) {
      const row = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return;
      writeEndOfStayDetail(reservationId, parseDetailLines(row.endOfStayComplementDetail), model.getMidStaySettledNotes(reservationId));
    },
    // specs/sas/adjustable-complement-amounts.md §3.6 rule 36 — the accounting ventilation of an ADJUSTED
    // arrival complement, decided here (by the fiche, at save time) and stored, so the export reads it
    // verbatim instead of deriving it. `autoAmount` is the complement the engine produced BEFORE the
    // adjustment: the postes are those of the auto complement, only their weights move.
    // No adjustment → the column is cleared and the export derives as it always has.
    syncComplementAllocation(reservationId, { autoAmount } = {}) {
      if (!HAS_COMPLEMENT_ALLOCATION || !HAS_COMPLEMENT_OVERRIDES) return null;
      const row = database.prepare('SELECT complementAmountOverride, complementAmount FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;
      if (row.complementAmountOverride == null) {
        database.prepare('UPDATE reservations SET complementAllocation = NULL WHERE id = ?').run(reservationId);
        return null;
      }
      const reservation = model.getByIdWithDetails(reservationId);
      if (!reservation) return null;
      const auto = autoAmount != null ? Number(autoAmount) : Number(row.complementAmount || 0);
      const base = splitComplementByPoste(arrivalComplementDetailFromReservation(reservation, { against: auto }).detail, auto);
      const allocation = allocateComplementAdjustment({ target: Number(row.complementAmount || 0), ...base });
      // §3.6 règle 33 — le plancher est une règle serveur, pas une politesse du champ : un ajustement
      // sous `hébergement + taxe` est remonté au plancher AVANT d'être stocké. Sans ça, la somme des
      // postes (bornée, elle) dépasserait le montant stocké et l'écart repartirait dans la ligne de
      // résidu de l'export — précisément ce que la règle 37 interdit.
      if (allocation.floored) {
        database.prepare("UPDATE reservations SET complementAmount = ?, complementAmountOverride = ?, updatedAt = datetime('now') WHERE id = ?")
          .run(allocation.total, allocation.total, reservationId);
      }
      const stored = {
        accommodation: allocation.accommodation,
        options: allocation.options,
        resources: allocation.resources,
        tax: allocation.tax,
        // Le montant que le moteur produisait avant l'ajustement : l'export s'en sert comme
        // dénominateur de son gross-up, pour ne pas re-gonfler une baisse volontaire (§3.6 règle 37).
        auto: round2(auto),
      };
      database.prepare('UPDATE reservations SET complementAllocation = ? WHERE id = ?')
        .run(JSON.stringify(stored), reservationId);
      return allocation;
    },
    // The floor an arrival-complement adjustment may not go under: the tourist tax + the accommodation
    // auto-gap, neither of which an adjustment ever touches (§3.6 rules 32-34). Returned to the client
    // so the field can refuse the value with a reason instead of silently clamping it.
    complementAdjustmentFloor(reservationId, autoAmount) {
      const reservation = model.getByIdWithDetails(reservationId);
      if (!reservation) return null;
      const auto = autoAmount != null ? Number(autoAmount) : Number(reservation.complementAmount || 0);
      const base = splitComplementByPoste(arrivalComplementDetailFromReservation(reservation, { against: auto }).detail, auto);
      return { ...base, floor: round2(base.accommodation + base.tax) };
    },
    // Rewrite the mid-stay lines of the end-of-stay complement and re-total it. Frozen once that
    // complement is collected (§3.5 rule 18): an amount already in the till is never re-priced.
    // `midStayLines` = the REMAINDER computed by the engine (what the notes have not collected).
    syncMidStayComplement(reservationId, midStayLines) {
      if (!HAS_ARRIVAL_EXTRAS_BASELINE) return;
      const row = database.prepare(`SELECT endOfStayComplementDetail, endOfStayComplementAmount,
                                           endOfStayComplementPaid, endOfStayComplementPaidCash
                                      FROM reservations WHERE id = ?`).get(reservationId);
      if (!row) return;
      if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) return;
      const { detail, amount } = mergeMidStayIntoDetail(row.endOfStayComplementDetail, midStayLines);
      const sameAmount = Math.abs(Number(row.endOfStayComplementAmount || 0) - amount) < 0.005;
      const nextDetail = detail.length ? JSON.stringify(detail) : null;
      if (sameAmount && nextDetail === (row.endOfStayComplementDetail || null)) return;
      // The register is left untouched: only the remainder half of the pair moves here.
      writeEndOfStayDetail(reservationId, detail, model.getMidStaySettledNotes(reservationId));
    },
  };}

module.exports = { build };
