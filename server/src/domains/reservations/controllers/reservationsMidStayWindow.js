/**
 * Routing of the lines sold mid-stay: the extras window, pinned routing, numbering of appended lines and the mid-stay note actions.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const { localNow } = require('../../../shared/localDate');
const db = require('../../../database');
const { nextLineId } = require('../utils/lineRowTarget');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { storedMidStayLines, extraLineKey, parseBaseline, settledByKey } = require('../../pricing/utils/midStayExtras');
const { isArrivalValidated } = require('../../pricing/utils/pricing/stayClock');
const { numberRepeatedCustomLines } = require('../../pricing/utils/pricing/storedLines');
const { planMidStayNote } = require('../utils/midStayNotePlan');
const reservationsModel = require('../models/reservationsModel');
const stayClockModel = require('../models/stayClockModel');
const { midStayExtrasWindow, arrivalLineFloors } = require('../utils/midStayExtrasWindow');
const { matchStoredCustomLines } = require('../utils/storedCustomLines');
const { parseNotes: parseMidStayNotes } = require('../../pricing/utils/midStayExtras');
const model = reservationsModel;
const { hasBedLinenOption, pastUnlockRequested, stayStartedNow } = require('./reservationsSupport');

// specs/sas/mid-stay-notes.md §4.3 — the two note actions carried by the payment PATCH. Business
// failures (nothing left to collect on that key, complement already settled…) are 409s carrying
// their code, so the fiche can show the reason and reload a fresh state.
function applyMidStayNoteActions(reservationId, body) {
  const settle = body.settleMidStayNote;
  const cancel = body.cancelMidStayNote;
  // specs/sas/adjustable-complement-amounts.md §3.4 — editing a note in place: same transactional
  // contract, same error codes.
  const adjust = body.adjustMidStayNote;
  if (!settle && !cancel && !adjust) return null;
  try {
    // Rule 22 — the dialog sends the ticked keys and the remainder it opened on; the amounts are
    // derived here against the stored remainder (the fiche was saved first), never taken from the client.
    if (settle) {
      const row = model.getRow(reservationId) || {};
      const { items } = planMidStayNote({
        opening: settle.opening, current: storedMidStayLines(row.endOfStayComplementDetail), checkedKeys: settle.checkedKeys,
      });
      model.settleMidStayNote(reservationId, { items, cash: Boolean(settle.cash) });
    }
    if (cancel) model.cancelMidStayNote(reservationId, cancel.id);
    if (adjust) {
      model.adjustMidStayNote(reservationId, {
        id: adjust.id, total: adjust.total, paidDate: adjust.paidDate, cash: adjust.cash,
      });
    }
    return null;
  } catch (err) {
    if (err && err.code === 'NOTE_NOT_FOUND') return { status: 404, body: { error: err.message, code: err.code } };
    if (err && err.code) return { status: 409, body: { error: err.message, code: err.code } };
    throw err;
  }
}
// The lines a preview prices, routed as the save will route them (S14-3): on a locked fiche whose window is open, each line keeps its stored
// routing and a new line takes the window's — the very pins `enterMidStayExtrasWindow` lays on the save's body. An admin unlock skips the window,
// as it does on the save.
function previewRoutedLines(req, reservationId, customOptions) {
  const lines = {
    options: req.body.selectedOptions, resources: req.body.selectedResources, customOptions, autoOptionsInComplement: req.body.autoOptionsInComplement,
  };
  if (!(reservationId > 0) || pastUnlockRequested(req)) return lines;
  const { today, nowTime } = localNow(stayClockModel.gestureNow());
  const window = midStayWindowRouting(reservationId, today, nowTime);
  if (!window) return lines;
  pinStoredRouting(lines, model.getStoredRouting(reservationId), window.toArrival);
  // Loop t15 S15-2 — and on the save's engine baseline: a late guest's unpaid arrival line raised at the door stays in the arrival complement.
  const { engineBaseline } = midStayWindowBaselines(reservationId, window, {
    options: lines.options, resources: lines.resources, customOptions: lines.customOptions,
  });
  return { ...lines, windowEngineInputs: { arrivalExtrasBaseline: engineBaseline } };
}
function withLineDiscounts(facts, discounts) {
  if (!discounts || typeof discounts !== 'object') return facts;
  const out = { ...facts };
  for (const [key, cents] of Object.entries(discounts)) out[key] = { ...(out[key] || {}), discountCents: Math.max(0, Math.round(Number(cents) || 0)) };
  return out;
}
// The payment flags a stored stay is priced on: the stored ones, never the request's (reservation-payment-ledger rule 13). Shared by the save
// and its preview (loop t14 S14-3): a fiche posting stale flags saw a new line in the paid solde that the save put in the arrival complement.
function storedPaymentFlagsOf(stored, depositDisabledFlag) {
  return {
    depositPaid: depositDisabledFlag ? false : Number(stored.depositPaid || 0) === 1,
    balancePaid: Number(stored.balancePaid || 0) === 1,
    complementPaid: Number(stored.complementPaid || 0) === 1,
  };
}
// specs/sas/mid-stay-extras-on-locked-fiche.md rule 8 — inside the window the routing of every line is
// the stored one (a mid-stay sale goes to the end-of-stay complement whatever it is), so the payload
// cannot move it; a line with no stored counterpart falls back to the engine's default.
function pinStoredRouting(body, routing, newLineInComplement = false) {
  const pin = (line, stored) => {
    const { inComplement, ...rest } = line;
    if (stored !== undefined) return { ...rest, inComplement: stored };
    return newLineInComplement ? { ...rest, inComplement: 1 } : rest;
  };
  // Rule 85 (loop t9 B9-5) — each body line takes its OWN stored routing (by `lineId`); two lines of one article never share one pin.
  const storedOf = (line, byLine, byArticle, articleId) => {
    if (line.newLine) return undefined;
    if (line.lineId != null && byLine && byLine.has(Number(line.lineId))) return byLine.get(Number(line.lineId));
    return byArticle.get(Number(articleId));
  };
  if (Array.isArray(body.options)) {
    body.options = body.options.map((o) => pin(o, storedOf(o, routing.optionLines, routing.options, o.optionId)));
  }
  if (Array.isArray(body.resources)) {
    body.resources = body.resources.map((r) => pin(r, storedOf(r, routing.resourceLines, routing.resources, r.resourceId)));
  }
  if (Array.isArray(body.customOptions)) {
    const matches = matchStoredCustomLines(body.customOptions, routing.customs);
    body.customOptions = body.customOptions.map((c, index) => pin(c, matches[index] ? matches[index].inComplement : undefined));
  }
  if (Array.isArray(body.autoOptionsInComplement)) {
    body.autoOptionsInComplement = body.autoOptionsInComplement
      .filter((optionId) => routing.options.get(Number(optionId)) === 1);
  }
}
// specs/reservations/reservation-save-keeps-pricing.md rule 19 — the contribs are the money each line collected, written by the
// payment flip only: a priced save carries the stored ones onto the posted lines, whatever the request says. The
// engine keeps them, and drops them on a line forced to the complement, like a catalogue option's.
function carryStoredCustomContribs(id, body) {
  if (!Array.isArray(body.customOptions) || body.customOptions.length === 0) return;
  const matches = matchStoredCustomLines(body.customOptions, model.getStoredRouting(id).customs);
  body.customOptions = body.customOptions.map((line, index) => ({
    ...line,
    acompteContribTtc: matches[index] ? matches[index].acompteContribTtc : null,
    soldeContribTtc: matches[index] ? matches[index].soldeContribTtc : null,
  }));
}
// specs/sas/mid-stay-extras-on-locked-fiche.md §3.3 — opens the window for this save when the fiche is
// locked and its end-of-stay complement is not collected. Pins everything rule 8 keeps locked
// (routing, tariff refresh, the bed counts of a linen sold at arrival) and returns the state the
// arrival floors are checked against; null when the window is closed or the fiche is unlocked.
// The window's routing (rule 102): open or not, and where a new line goes. Shared by the save and its preview (loop t14 S14-3).
function midStayWindowRouting(id, today, nowTime, { atArrival = false } = {}) {
  // Rule 102 — one moment: the window, the lock and the routing of a new line read the stay clock at the gesture's `now`.
  const started = stayStartedNow(id);
  const row = model.getRow(id);
  if (!midStayExtrasWindow(row, today, nowTime, started).extrasEditable) return null;
  // Guest-app rule 110 a, pricing-components rule 102 — the check-in hour has passed but the arrival is not validated and its complement is not
  // collected (the guest is late): the arrival complement is still open. Its unpaid arrival lines are not frozen (an order is changed at the
  // door), and an `atArrival` gesture routes its new line to that complement and never reads it as a sale of the stay.
  const arrivalOpen = started && !isArrivalValidated(row)
    && Number(row.complementPaid || 0) !== 1 && Number(row.complementPaidCash || 0) !== 1;
  return { row, started, arrivalOpen, toArrival: !started || (atArrival && arrivalOpen) };
}
function enterMidStayExtrasWindow(id, body, today, nowTime, { atArrival = false } = {}) {
  const window = midStayWindowRouting(id, today, nowTime, { atArrival });
  if (!window) return null;
  const { row, toArrival } = window;
  // The fiche is locked, so the stay has started whether or not the check-in was marked: pin what it
  // carries now as « sold at arrival » (rule 10), unconditionally.
  pinStoredRouting(body, model.getStoredRouting(id), toArrival);
  body.refreshPricingToCurrent = false;
  const baselines = midStayWindowBaselines(id, window, body);
  // Rule 8 — the bed counts follow the linen line: they move only when the payload brings a bed-linen
  // option that was not sold at arrival; in every other case they stay what is stored.
  const floors = arrivalLineFloors(baselines.peeked, baselines.beforeLines);
  const newLinen = (Array.isArray(body.options) ? body.options : [])
    .filter((option) => !floors[extraLineKey(option)]);
  if (!hasBedLinenOption(newLinen)) {
    body.singleBeds = row.singleBeds;
    body.doubleBeds = row.doubleBeds;
  }
  return {
    baseline: baselines.frozenBaseline, beforeLines: baselines.beforeLines, started: window.started,
    engineBaseline: baselines.engineBaseline, openKeys: baselines.openKeys, rebaseKeys: baselines.arrivalKeys,
  };
}
// The baselines an open window prices on (rule 102): the arrival floors, and the engine's, where a key of the open arrival complement (a late
// guest's unpaid arrival lines, an `atArrival` gesture's new lines) never reads above the baseline. Read, not written: the baseline is stored by
// the write itself, after every refusal of the save. Shared by the save and its preview (loop t15 S15-2), so both price on one baseline.
// `lines`: the gesture's lines (`options` / `resources` / `customOptions`), already pinned.
function midStayWindowBaselines(id, window, lines) {
  const { row, started, arrivalOpen, toArrival } = window;
  const peeked = model.peekArrivalExtrasBaseline(id);
  const beforeLines = model.readExtraLinesWithQuantity(id);
  const openKeys = arrivalOpen ? openArrivalKeys(beforeLines, row.midStaySettledNotes) : [];
  const newKeys = started && toArrival ? appendedLineKeys(lines) : [];
  const parsed = parseBaseline(peeked) || {};
  const frozenBaseline = openKeys.length ? JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([key]) => !openKeys.includes(key)))) : peeked;
  // Rule 102 d (loop t3, T3-2) — a key of the open arrival complement is the arrival's whatever the gesture does to it (offered, billed again,
  // discounted): the engine never reads it above the baseline, and the rebase after the write holds what its arrival lines then hold.
  const arrivalKeys = [...new Set([...openKeys, ...newKeys])];
  const engineBaseline = started
    ? (arrivalKeys.length ? JSON.stringify({ ...parsed, ...Object.fromEntries(arrivalKeys.map((key) => [key, ARRIVAL_LINE_NEVER_MID_STAY])) }) : peeked)
    : (model.getArrivalExtrasBaseline(id) || null);
  return {
    peeked, beforeLines, openKeys, arrivalKeys, frozenBaseline, engineBaseline,
  };
}
// An amount no arrival line reaches: a key the gesture sends to the open arrival complement is never read above the baseline (rule 102).
const ARRIVAL_LINE_NEVER_MID_STAY = 1e9;
// The keys whose every stored line is collected at the arrival and paid by no card before it: the open arrival complement's own (rule 102). An
// offered line counts (loop t3, T3-2): offered at the door by mistake, it is billed again or removed there, until the arrival is validated.
function openArrivalKeys(beforeLines, notesRaw) {
  const prepaid = new Set(Object.keys(settledByKey(parseMidStayNotes(notesRaw).filter((note) => note && note.beforeArrival))));
  const byKey = new Map();
  for (const line of beforeLines || []) {
    const key = extraLineKey(line);
    if (!key) continue;
    byKey.set(key, (byKey.get(key) !== false) && line.collectAt === 'arrival');
  }
  return [...byKey].filter(([key, open]) => open && !prepaid.has(key)).map(([key]) => key);
}
// The keys of the lines a gesture appends (`newLine`), as the writer will key them.
function appendedLineKeys(body) {
  return [...(body.options || []), ...(body.resources || []), ...(body.customOptions || []).map((line) => ({ ...line, isCustom: true }))]
    .filter((line) => line && line.newLine)
    .map((line) => extraLineKey(line))
    .filter(Boolean);
}
// Rule 85 — a line the caller appends (`newLine`) is numbered before the engine prices it, so its key is the one it keeps once written.
// Every posted line then names its key: the article's first line keeps `opt:<id>` / `res:<id>`, a later one is `line:<table>:<lineId>`, so the
// arrival floors and the routing of a save judge each line on its own (rule 85).
function numberAppendedLines(body) {
  for (const [list, table] of [['options', 'reservation_options'], ['resources', 'reservation_resources']]) {
    if (!Array.isArray(body[list])) continue;
    const numbered = body[list].map((line) => (line && line.newLine && line.lineId == null ? { ...line, lineId: nextLineId(db, table) } : line));
    body[list] = keyLines(table, numbered.map((line) => ({ ...line }))).map(({ key }, index) => (
      key.startsWith('line:') && !numbered[index].isCustom ? { ...numbered[index], lineKey: key } : numbered[index]
    ));
  }
}
// Rule 94 (loop t2 N-4) — a custom line the save appends (no stored line answers it) under a label another custom line of the stay holds is
// numbered (« Bière locale (2) »), as a sale's and the arrival SAS's are: its payment, its discount and its removal stay its own. A stored line
// keeps its label, so a stay that already holds two lines of one label (stored before this rule) keeps them as they are.
// The preview (S14-1) and the creation (S14-2, `id` 0: nothing stored, every repeat is numbered) take the same numbering.
function numberRepeatedCustomLabels(id, body) {
  body.customOptions = numberedCustomLinesOf(id, body.customOptions);
}
function numberedCustomLinesOf(id, customOptions) {
  if (!Array.isArray(customOptions) || customOptions.length < 2) return customOptions;
  const matches = matchStoredCustomLines(customOptions, id > 0 ? model.getStoredRouting(id).customs : []);
  return numberRepeatedCustomLines(customOptions, (index) => Boolean(matches[index]));
}
// The priced lines as the writer takes them: a line the engine did not number (the article's FIRST, whose key stays the legacy one) still
// names the stored line the posted request named, so a save that drops the first of two lines does not hand the survivor the dropped one's
// row (rule 85). The engine's own output is never touched.
function withPostedLineIds(pricedLines, postedLines, articleField) {
  const named = new Set((pricedLines || []).filter((line) => line.lineId != null).map((line) => Number(line.lineId)));
  const free = new Map();
  for (const posted of postedLines || []) {
    if (posted.lineId == null || named.has(Number(posted.lineId))) continue;
    const article = Number(posted[articleField]);
    free.set(article, [...(free.get(article) || []), Number(posted.lineId)]);
  }
  return (pricedLines || []).map((line) => {
    const queue = line.lineId == null ? free.get(Number(line[articleField])) : null;
    return queue && queue.length ? { ...line, lineId: queue.shift() } : line;
  });
}

module.exports = { applyMidStayNoteActions, carryStoredCustomContribs, enterMidStayExtrasWindow, numberAppendedLines, numberRepeatedCustomLabels, numberedCustomLinesOf, previewRoutedLines, storedPaymentFlagsOf, withLineDiscounts, withPostedLineIds };
