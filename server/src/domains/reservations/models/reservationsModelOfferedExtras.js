/**
 * Paid / offered complement extras and the end-of-stay detail writer: the helpers the SAS commits and
 * the fiche save share.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const paymentsPort = require('../ports/payments');
const { syncDepartureChargeLines, notDepartureCharge } = require('../utils/departureChargeLines');
const { reconcileEndOfStayLines } = require('../utils/endOfStayAdjustment');
const { keepRealLines } = require('../utils/departureSasPlan');
const stayClockModel = require('./stayClockModel');
const { hasLineId } = require('../utils/lineRowTarget');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { restoredPartyOf, removalText } = require('../utils/addedGuestsOffer');
const { overrideAfterOfferedGaps, isOfferableGapLine } = require('../utils/offeredGaps');
const { withEndOfStayOffers, endOfStayCollected } = require('../utils/endOfStayOffers');
const { arrivalComplementDetailFromReservation, parseDetailLines } = require('./reservationsModelShared');

function build(ctx) {
  const { database, reapplyComplementOverride } = ctx;
  function readEndOfStayOverride(reservationId) {
    const row = database.prepare('SELECT endOfStayComplementAmountOverride FROM reservations WHERE id = ?').get(reservationId);
    return row && row.endOfStayComplementAmountOverride != null ? Number(row.endOfStayComplementAmountOverride) : null;
  }
  // Quand la base de référence des extras doit-elle exister ? — specs/sas/mid-stay-extras-to-end-of-stay-complement.md
  // §3.1 rule 3, élargi le 2026-08-22 puis corrigé le 2026-08-24.
  //
  // Elle marquait « le séjour a commencé », par le calendrier. Deux corrections successives :
  //
  // 1. Il manquait le cas qui perd de l'argent : **un complément d'arrivée déjà encaissé est clos**.
  //    Ce qu'on vend après, séjour commencé ou non, ne peut plus y entrer — le moteur le gèle — et
  //    sans base de référence il n'entrait nulle part non plus : une option de 30 € ajoutée sur un
  //    complément encaissé montait le total du séjour sans qu'aucune échéance ne la réclame
  //    (constaté en production le 2026-08-22). L'encaissement ferme donc le bucket.
  // 2. Le calendrier répondait à une AUTRE question que « le client est-il là ? »
  //    (specs/sas/arrival-moment-is-the-check-in.md). Le jour de l'arrivée, avant tout check-in, la base
  //    était déjà posée : une option ajoutée à la main passait donc pour « vendue en cours de séjour »
  //    et partait au complément de fin de séjour. L'arrivée est un acte de l'opérateur — le check-in
  //    ou le SAS d'arrivée —, jamais une date.
  const arrivalExtrasBaselineIsDue = (row) => {
    if (Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1) return true;
    // Rules 20, 44: « started » is the check-in time having passed, answered by the stay clock. The arrival mark and the
    // arrival SAS no longer route a sale (they only change the display).
    const phase = stayClockModel.create(database).phaseForReservation(row.id, stayClockModel.gestureNow());
    return Boolean(phase && phase.started);
  };
  // Single write point for « the end-of-stay complement + its register »: the detail, the re-summed
  // amount and the notes always move together, so the remainder + register invariant can't drift.
  // Rule 90.2: the departure charges of the detail written are the stay's departure lines, in the same write — created by the departure
  // SAS's commit (`asLines`), kept in step by every other rewrite of a stay that holds them.
  const writeEndOfStayDetail = (reservationId, detailLines, notes, { asLines = false } = {}) => {
    // An OFFERED line (specs/sas/sas-offer-complement-lines.md §3.3) is worth 0 € but must survive every
    // rewrite: it is the trace of the geste commercial and the only way to un-offer it on a re-open.
    // The « Ajustement » line is filtered out here on purpose: it is not a real line, it is recomputed
    // just below from whatever the real ones now weigh.
    const real = keepRealLines(detailLines);
    // specs/sas/adjustable-complement-amounts.md §3.3 rule 20 — every path that rewrites the detail goes
    // through here, so the operator's adjustment is re-applied by all of them: the mid-stay sync of a
    // fiche save, settling or cancelling a note, offering a line, a departure-SAS re-run.
    const { lines, amount } = reconcileEndOfStayLines({ lines: real, override: readEndOfStayOverride(reservationId) });
    const detailJson = lines.length ? JSON.stringify(lines) : null;
    syncDepartureChargeLines(database, reservationId, lines, { create: asLines });
    database.prepare(`UPDATE reservations SET endOfStayComplementAmount = ?, endOfStayComplementDetail = ?,
                             midStaySettledNotes = ?, updatedAt = datetime('now') WHERE id = ?`)
      .run(amount, detailJson, (notes && notes.length) ? JSON.stringify(notes) : null, reservationId);
    return amount;
  };
  // Rule 85 — « Offrir » names ONE line. The first line of an article keeps the ref `{ kind, id }` of every line stored before a second sale
  // existed; a later line of the article is `{ kind, id, lineId }`, and its key in a recap (`option:5:12`) says so.
  const firstLineIds = (table, articleColumn, reservationId) => {
    const first = new Map();
    if (!hasLineId(database, table)) return first;
    for (const row of database.prepare(`SELECT ${articleColumn} AS article, MIN(lineId) AS lineId FROM ${table} WHERE reservationId = ? GROUP BY ${articleColumn}`).all(reservationId)) {
      first.set(Number(row.article), Number(row.lineId));
    }
    return first;
  };
  const lineRefKey = (kind, id, lineId, first) => (lineId == null || first.get(Number(id)) === Number(lineId) ? `${kind}:${Number(id)}` : `${kind}:${Number(id)}:${Number(lineId)}`);
  const refKeyOf = (ref, firstByKind) => lineRefKey(String(ref.kind), ref.id, ref.lineId, firstByKind[String(ref.kind)] || new Map());
  // The recap key of a complement line's ref on this stay (rule 85): a ref without `lineId` names the article's first line.
  const detailRefKeyOf = (reservationId) => {
    const first = { option: firstLineIds('reservation_options', 'optionId', reservationId), resource: firstLineIds('reservation_resources', 'resourceId', reservationId) };
    return (ref) => (ref.kind === 'option' || ref.kind === 'resource' ? refKeyOf(ref, first) : `${ref.kind}:${Number(ref.id)}`);
  };
  // Loop t7 UI7-2 (rule 107 d) — the recap keys of the lines a SAS commit offers that the guest already paid by a note and that were not
  // offered before it: what its 409 OVERPAID names, so « Garder » on the SAS puts exactly those lines back to billed. Read after the
  // refused transaction rolled back (the stored lines are the ones before the commit).
  const LINE_TABLE_OF = { option: ['reservation_options', 'optionId'], resource: ['reservation_resources', 'resourceId'] };
  const paidOfferKeysOf = (reservationId, refs) => {
    if (!Array.isArray(refs) || refs.length === 0) return [];
    const notesOnKey = (...args) => paymentsPort.notesOnKey(...args);
    const facts = require('../ports/stayRepository').create(database).lineFacts(reservationId);
    const keyOf = detailRefKeyOf(reservationId);
    const keys = [];
    for (const ref of refs) {
      let line = null;
      if (ref.kind === 'custom') {
        line = database.prepare(`SELECT lineId, offered FROM reservation_custom_options WHERE id = ? AND reservationId = ?${notDepartureCharge(database)}`).get(Number(ref.id), reservationId);
      } else if (LINE_TABLE_OF[ref.kind] && hasLineId(database, LINE_TABLE_OF[ref.kind][0])) {
        const [table, column] = LINE_TABLE_OF[ref.kind];
        line = ref.lineId != null
          ? database.prepare(`SELECT lineId, offered FROM ${table} WHERE reservationId = ? AND ${column} = ? AND lineId = ?`).get(reservationId, Number(ref.id), Number(ref.lineId))
          : database.prepare(`SELECT lineId, offered FROM ${table} WHERE reservationId = ? AND ${column} = ? ORDER BY lineId LIMIT 1`).get(reservationId, Number(ref.id));
      }
      if (!line || Number(line.offered || 0) === 1) continue;
      const factKey = Object.keys(facts).find((k) => facts[k].table === ref.kind && Number(facts[k].lineId) === Number(line.lineId));
      if (factKey && notesOnKey(database, reservationId, factKey) > 0) keys.push(keyOf(ref));
    }
    return keys;
  };
  // Loop t9 A9-4 (reception-role-checkin-only rule 18 b) — the recap keys of the offered paid lines whose money is owed back: what a reception
  // commit's 409 LINE_OWED names (keys only, no amount), so the dialog puts them back to offered and the next « Valider » goes through.
  const ID_COLUMN_OF = { option: ['reservation_options', 'optionId'], resource: ['reservation_resources', 'resourceId'], custom: ['reservation_custom_options', 'id'] };
  const owedOfferKeysOf = (reservationId) => {
    const facts = require('../ports/stayRepository').create(database).lineFacts(reservationId);
    const keyOf = detailRefKeyOf(reservationId);
    const keys = [];
    for (const factKey of Object.keys(paymentsPort.owedBackByKey(database, reservationId))) {
      const fact = facts[factKey];
      if (!fact || !ID_COLUMN_OF[fact.table] || !hasLineId(database, ID_COLUMN_OF[fact.table][0])) continue;
      const [table, column] = ID_COLUMN_OF[fact.table];
      const line = database.prepare(`SELECT ${column} AS id, lineId, offered FROM ${table} WHERE reservationId = ? AND lineId = ?`).get(reservationId, Number(fact.lineId));
      if (!line || Number(line.offered || 0) !== 1) continue;
      keys.push(keyOf(fact.table === 'custom' ? { kind: 'custom', id: Number(line.id) } : { kind: fact.table, id: Number(line.id), lineId: Number(line.lineId) }));
    }
    return keys;
  };
  // A SAS commit's transaction, its OVERPAID refusal naming the paid lines it offered, its LINE_OWED the owed lines to keep offered.
  const runNamingPaidOffers = (tx, reservationId, refs) => {
    try {
      return tx();
    } catch (err) {
      const body = err && err.refusal && err.refusal.body;
      if (body && body.code === 'OVERPAID') body.overpaymentKeys = paidOfferKeysOf(reservationId, refs);
      if (body && body.code === 'LINE_OWED') body.owedKeys = owedOfferKeysOf(reservationId);
      throw err;
    }
  };
  // specs/sas/sas-offer-complement-lines.md §3.3 rule 9 — apply the operator's « Offrir » decisions to the
  // in-complement extras. `refs` is the AUTHORITATIVE offered set (`[{ kind, id }]`): a line named in it
  // is offered, one absent from it is billed — so un-offering works on a re-open. Offering never loses
  // the price (a catalogue row keeps `unitPrice`/`billedUnits`, a custom row keeps `amount`), and
  // `complementAmount` moves by exactly the real price of every line that changed state.
  //
  // `skipSasOrigin` is what keeps the ARRIVAL commit coherent: the lines the SAS itself writes are
  // deleted and re-inserted a few lines below with their own offered flag, so they must not be steered
  // from here. At CHECK-OUT (the recalled arrival complement) every in-complement line is addressable.
  // The read half: which rows the offered set flips, and how far it moves `complementAmount`. Shared by
  // the commit (which then writes) and the arrival preview (which writes nothing) —
  // specs/sas/sas-arrival-total-server-side.md rule 1.
  const planOfferedComplementExtras = (reservationId, refs, { skipSasOrigin = false } = {}) => {
    const none = { delta: 0, writes: [], stored: null };
    if (!Array.isArray(refs)) return none;
    const frozen = database.prepare('SELECT complementAmount, complementPaid FROM reservations WHERE id = ?').get(reservationId);
    if (!frozen || Number(frozen.complementPaid || 0) === 1) return none;
    const writes = [];
    const firstOptions = firstLineIds('reservation_options', 'optionId', reservationId);
    const firstResources = firstLineIds('reservation_resources', 'resourceId', reservationId);
    const wanted = new Set(refs
      .filter((x) => x && x.kind && x.id != null)
      .map((x) => refKeyOf(x, { option: firstOptions, resource: firstResources })));
    let delta = 0;
    const move = (isOffered, want, real) => {
      if (want === isOffered) return false;
      delta = round2(delta + (want ? -real : real));
      return true;
    };

    const options = database.prepare(`
      SELECT ${hasLineId(database, 'reservation_options') ? 'ro.lineId, ' : ''}ro.optionId, COALESCE(ro.offered, 0) AS offered, COALESCE(ro.sasArrivalOrigin, 0) AS sasArrivalOrigin,
             COALESCE(
               NULLIF(ro.totalPrice, 0),
               NULLIF(round(COALESCE(ro.unitPrice, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2), 0),
               round(COALESCE(o.price, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2)
             ) AS realPrice
        FROM reservation_options ro JOIN read_options o ON ro.optionId = o.id
       WHERE ro.reservationId = ? AND COALESCE(ro.inComplement, 0) = 1
    `).all(reservationId);
    // Rule 85: each line is repriced on ITS own row (a second sale of the article is another row with its own amount).
    const setOption = database.prepare(`UPDATE reservation_options SET offered = ?, totalPrice = ? WHERE ${hasLineId(database, 'reservation_options') ? 'lineId = ?' : 'reservationId = ? AND optionId = ?'}`);
    for (const o of options) {
      if (skipSasOrigin && Number(o.sasArrivalOrigin) === 1) continue;
      const real = round2(o.realPrice);
      const want = wanted.has(lineRefKey('option', o.optionId, o.lineId, firstOptions));
      if (!move(Number(o.offered) === 1, want, real)) continue;
      writes.push(() => setOption.run(want ? 1 : 0, want ? 0 : real, ...(o.lineId != null ? [o.lineId] : [reservationId, o.optionId])));
    }

    const resources = database.prepare(`
      SELECT ${hasLineId(database, 'reservation_resources') ? 'rr.lineId, ' : ''}rr.resourceId, COALESCE(rr.offered, 0) AS offered,
             COALESCE(
               NULLIF(rr.totalPrice, 0),
               NULLIF(round(COALESCE(rr.unitPrice, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2), 0),
               round(COALESCE(rs.price, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2)
             ) AS realPrice
        FROM reservation_resources rr JOIN read_resources rs ON rr.resourceId = rs.id
       WHERE rr.reservationId = ? AND COALESCE(rr.inComplement, 0) = 1
    `).all(reservationId);
    const setResource = database.prepare(`UPDATE reservation_resources SET offered = ?, totalPrice = ? WHERE ${hasLineId(database, 'reservation_resources') ? 'lineId = ?' : 'reservationId = ? AND resourceId = ?'}`);
    for (const res of resources) {
      const real = round2(res.realPrice);
      const want = wanted.has(lineRefKey('resource', res.resourceId, res.lineId, firstResources));
      if (!move(Number(res.offered) === 1, want, real)) continue;
      writes.push(() => setResource.run(want ? 1 : 0, want ? 0 : real, ...(res.lineId != null ? [res.lineId] : [reservationId, res.resourceId])));
    }

    // A custom line keeps its `amount` whatever happens — the read layer already resolves an offered
    // one to 0 € (`CASE WHEN offered = 1 THEN 0 ELSE amount END`), so the toggle is lossless for free.
    const customs = database.prepare(`
      SELECT id, amount, COALESCE(offered, 0) AS offered, COALESCE(sasArrivalOrigin, 0) AS sasArrivalOrigin
        FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(inComplement, 0) = 1
    `).all(reservationId);
    const setCustom = database.prepare('UPDATE reservation_custom_options SET offered = ? WHERE id = ?');
    for (const c of customs) {
      if (skipSasOrigin && Number(c.sasArrivalOrigin) === 1) continue;
      const real = round2(c.amount);
      const want = wanted.has(`custom:${Number(c.id)}`);
      if (!move(Number(c.offered) === 1, want, real)) continue;
      writes.push(() => setCustom.run(want ? 1 : 0, c.id));
    }

    // specs/platforms/platform-extra-guest-complement.md rule 17 — the added guests are one line, offered through
    // the reservation's own flag (the in-brut part is never touched: the engine masks the arrival part only).
    const eg = database.prepare('SELECT extraGuestComplementSurcharge AS real, COALESCE(extraGuestSurchargeOffered, 0) AS offered FROM reservations WHERE id = ?').get(reservationId);
    const real = round2(eg && eg.real);
    if (real > 0 && move(Number(eg.offered) === 1, wanted.has('extraGuests:0'), real)) {
      writes.push(() => database.prepare('UPDATE reservations SET extraGuestSurchargeOffered = ? WHERE id = ?')
        .run(Number(eg.offered) === 1 ? 0 : 1, reservationId));
    }
    return { delta, writes, stored: Number(frozen.complementAmount || 0) };
  };
  const applyOfferedComplementExtras = (reservationId, refs, options = {}) => {
    const { delta, writes, stored } = planOfferedComplementExtras(reservationId, refs, options);
    for (const write of writes) write();
    if (delta === 0) return;
    const next = Math.max(0, round2(stored + delta));
    database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(next, reservationId);
    // Offrir une ligne change la COMPOSITION du complément, pas le montant annoncé : l'ajustement
    // reprend la main, et sa ventilation se recalcule sur les lignes qui restent.
    reapplyComplementOverride(reservationId, next);
  };
  // specs/sas/offer-whole-complement.md rule 5 — offering the added people takes them off the reservation: the party goes back to the one the
  // solde was paid for, through the fiche's own save (the engine re-prices, the gaps vanish because the people are gone).
  const removeAddedGuests = (reservationId, { preview = false } = {}) => {
    const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
    const restored = row && Number(row.complementPaid || 0) !== 1 ? restoredPartyOf({ ...row, complementGapBasis: (ctx.model.getByIdWithDetails(reservationId) || {}).complementGapBasis }) : null;
    if (!restored) return false;
    const body = require('../utils/stayOrderLines').storedBody(reservationId);
    if (!body) return false;
    const result = require('../ports/stayFacade').performUpdate(reservationId, { ...body, removeAddedGuests: true }, { silent: preview });
    if (result.status !== 200) throw Object.assign(new Error((result.body && result.body.error) || 'Voyageurs ajoutés : retrait impossible.'), { refusal: { status: result.status, body: result.body } });
    ctx.model.addHistoryEntry(reservationId, 'update', [{ field: 'addedGuestsOffered', label: 'Voyageurs ajoutés offerts', from: null, to: removalText(restored) }]);
    return true;
  };
  // Rules 10-12 — the offered keys of the other gap lines: stored, and lowering the complement by their amount (the adjustment, whose allocation
  // books each on its own poste). The last gesture wins: a non-empty set replaces a typed amount; emptying it clears the amount it stood for,
  // unless the request itself types one (`typedOverride`, already written by the save). Only keys that still name a line are kept (rule 9).
  const storeOfferedGaps = (reservationId, keys, autoAmount, { typedOverride = null } = {}) => {
    if (keys === undefined) return;
    const row = database.prepare('SELECT complementOfferedGaps, complementPaid FROM reservations WHERE id = ?').get(reservationId);
    if (!row || Number(row.complementPaid || 0) === 1) return;
    let before = [];
    try { before = JSON.parse(row.complementOfferedGaps) || []; } catch { before = []; }
    if (!keys.length && !before.length) return;
    const detail = keys.length ? arrivalComplementDetailFromReservation(ctx.model.getByIdWithDetails(reservationId), { against: autoAmount }).detail : [];
    const live = new Set(detail.filter(isOfferableGapLine).map((line) => line.key));
    const kept = keys.filter((key) => live.has(key));
    const override = overrideAfterOfferedGaps({ auto: autoAmount, detail, keys: kept });
    database.prepare("UPDATE reservations SET complementOfferedGaps = ?, updatedAt = datetime('now') WHERE id = ?").run(kept.length ? JSON.stringify(kept) : null, reservationId);
    if (override != null) database.prepare('UPDATE reservations SET complementAmountOverride = ? WHERE id = ?').run(override, reservationId);
    else if (before.length && !(typedOverride != null && !keys.length)) database.prepare('UPDATE reservations SET complementAmountOverride = NULL WHERE id = ?').run(reservationId);
  };
  // The departure SAS recalls the unpaid arrival complement, the fiche's save lays the form's keys: the same two gestures, on the stored complement
  // (the engine's figure, plus the money it routes elsewhere as the arrival SAS keeps it, laid under the adjustment). Nothing asked, nothing stored,
  // nobody removed → nothing written: a plain save must not rewrite a complement the engine routes elsewhere (rule 122).
  const applyOfferedGaps = (reservationId, { keys, removeGuests = false, auto: knownAuto = null, typedOverride = null, preview = false }) => {
    const removed = removeGuests ? removeAddedGuests(reservationId, { preview }) : false;
    if (keys === undefined) return;
    const row = database.prepare('SELECT complementAmount, complementPaid, complementOfferedGaps FROM reservations WHERE id = ?').get(reservationId);
    if (!row || Number(row.complementPaid || 0) === 1) return;
    let before = [];
    try { before = JSON.parse(row.complementOfferedGaps) || []; } catch { before = []; }
    if (!removed && !keys.length && !before.length) return;
    const routed = ctx.arrivalComplementEngine ? ctx.complementRoutedElsewhereCents(reservationId) : 0;
    const engine = knownAuto != null ? round2(knownAuto) : ctx.arrivalComplementEngine ? round2(ctx.arrivalComplementEngine(reservationId)) : round2(row.complementAmount);
    const auto = round2(Math.max(0, Math.round(engine * 100) + routed) / 100);
    database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(auto, reservationId);
    storeOfferedGaps(reservationId, keys, auto, { typedOverride });
    reapplyComplementOverride(reservationId, auto);
  };
  // Rule 13 — the fiche offers the stored end-of-stay lines the way the departure SAS does: the same flags through the one write point (the amount is re-summed
  // there, the adjustment re-applied). A collected complement is closed (rule 4). Returns whether anything moved.
  const applyOfferedEndOfStayLines = (reservationId, keys) => {
    if (keys === undefined) return false;
    const row = database.prepare('SELECT endOfStayComplementDetail, endOfStayComplementPaid, endOfStayComplementPaidCash FROM reservations WHERE id = ?').get(reservationId);
    if (!row || endOfStayCollected(row)) return false;
    const detail = parseDetailLines(row.endOfStayComplementDetail);
    const next = withEndOfStayOffers(detail, keys);
    if (next.every((line, i) => line === detail[i])) return false;
    writeEndOfStayDetail(reservationId, next, ctx.model.getMidStaySettledNotes(reservationId));
    return true;
  };
  return { applyOfferedComplementExtras, applyOfferedEndOfStayLines, applyOfferedGaps, removeAddedGuests, storeOfferedGaps, arrivalExtrasBaselineIsDue, detailRefKeyOf, lineRefKey, planOfferedComplementExtras, readEndOfStayOverride, refKeyOf, runNamingPaidOffers, writeEndOfStayDetail };
}

module.exports = { build };
