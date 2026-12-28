/**
 * The arrival and departure SAS plans (what a commit would write) and the arrival complement detail.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const paymentsPort = require('../ports/payments');
const { isChoreFreeChannel } = require('../../catalogue/utils/platformNameFormat');
const { END_OF_STAY_CLEANING_LABEL } = require('../utils/checkoutComplement');
const { extraLineKey, settledByKey } = require('../../pricing/utils/midStayExtras');
const { reconcileEndOfStayLines } = require('../utils/endOfStayAdjustment');
const { realOfStoredLine, storeLine, keepRealLines, paidLinesOf, recalledArrivalAfter, isRecalled } = require('../utils/departureSasPlan');
const { ADDED_GUESTS_TAX_LABEL } = require('../../../shared/platformPaidGuests');
const { upsellOutcome, arrivalComplementAfter } = require('../utils/arrivalSasPlan');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { GAP_KINDS } = require('../../catalogue/utils/complementGapLines');
const { restoredPartyOf, removalText } = require('../utils/addedGuestsOffer');
const { isOfferableGapLine, isTaxLine, TAX_DUE_REASON } = require('../utils/offeredGaps');
const { parseComplementAllocation } = require('../utils/complementAllocation');
const { SAS_UPSELL_NAMES, arrivalComplementDetailFromReservation, complementTaxIsAddition, installmentRestLines, endOfStayCollectedElsewhere, parseDetailLines, upsellCountsOf, upsellIdsOf, upsellIntentsOf, upsellLabelOf } = require('./reservationsModelShared');

// The offered gap keys the stay stores (rule 11), and the amount the lines are laid out against once an adjustment lowers the complement.
function storedGapKeysOf(r) {
  try { const keys = JSON.parse(r.complementOfferedGaps); return Array.isArray(keys) ? keys : []; } catch { return []; }
}
function autoOfReservation(r) {
  const allocation = parseComplementAllocation(r.complementAllocation);
  return allocation && allocation.auto != null ? allocation.auto : Number(r.complementAmount || 0);
}

function build(ctx) {
  const { applyOfferedGaps, arrivalComplementEngine, database, detailRefKeyOf, eveningCentsOf, frozenRouting, lineRefKey, model, planOfferedComplementExtras, readEndOfStayOverride, refKeyOf, sasLinesAfter, splitComponentItems, writeArrivalComplement } = ctx;

  return {
    /**
     * The arrival SAS plan (specs/sas/sas-arrival-total-server-side.md §3.1): the recap lines, the stored
     * complement before and after this run, and what the commit will write. PURE READ — the preview
     * calls it on a draft, `commitArrivalSas` calls it at the start of its transaction and writes what
     * it says. One computation, two callers: they cannot diverge.
     *
     * `input` is the commit's own input: `complementItems` (resolved, plugin items included),
     * `cleaningAdded` / `bathLinenAdded` (tri-state), `cleaningOffered` / `bathLinenOffered`,
     * `soldOptions` (intent, or undefined), `offeredExtras` (authoritative refs, or undefined).
     */
    planArrivalSas(reservationId, input = {}, { withExistingLines = true, lockOwedPaidLines = false } = {}) {
      const { complementItems = [], soldOptions, offeredExtras, offeredGapKeys, removeAddedGuests } = input;
      const intents = upsellIntentsOf(input);
      const row = database.prepare(`SELECT complementAmount, complementPaid, complementAmountOverride FROM reservations WHERE id = ?`).get(reservationId);
      if (!row) return null;
      const paid = Number(row.complementPaid || 0) === 1;
      // What THIS run writes as SAS-origin rows (and, rule 90.3, the evening components it puts on a session line).
      // A component item may be 0 €: the evening of sessions that left the evening band shrinks the component back to nothing.
      const { lines: items, hosted } = splitComponentItems(reservationId, (complementItems || [])
        .filter((i) => i && String(i.label || '').trim() && (Number(i.amount) > 0 || (i.component && Number(i.amount) === 0)))
        .map((i) => ({ ...i, label: String(i.label).trim(), amount: round2(i.amount), offered: Boolean(i.offered) })), { open: !paid });
      const override = row.complementAmountOverride != null ? Number(row.complementAmountOverride) : null;
      // The itemised pre-existing complement is for the recap only: the commit, which never renders,
      // skips it (the totals below never read it).
      const r = (withExistingLines && model.getByIdWithDetails(reservationId)) || { options: [], resources: [] };
      const restoredParty = restoredPartyOf(r);

      // The pre-existing complement, itemised as the recap shows it, with this run's « Offrir » set.
      const lines = [];
      const recapFirst = { option: new Map(), resource: new Map() };
      for (const [list, kind, field] of [[r.options, 'option', 'optionId'], [r.resources, 'resource', 'resourceId']]) {
        for (const x of list || []) {
          if (Number(x.isCustom || 0) === 1 || x.lineId == null) continue;
          const held = recapFirst[kind].get(Number(x[field]));
          if (held == null || Number(x.lineId) < held) recapFirst[kind].set(Number(x[field]), Number(x.lineId));
        }
      }
      const offeredSet = Array.isArray(offeredExtras)
        ? new Set(offeredExtras.filter((x) => x && x.kind && x.id != null).map((x) => refKeyOf(x, recapFirst)))
        : null;
      const isOffered = (key, storedOffered) => (offeredSet ? offeredSet.has(key) : storedOffered);
      const complementCollected = paid;
      const extras = [
        ...(r.options || []).map((x) => ({ ...x, refKind: Number(x.isCustom || 0) === 1 ? 'custom' : 'option', refId: Number(x.isCustom || 0) === 1 ? x.customOptionId : x.optionId })),
        ...(r.resources || []).map((x) => ({ ...x, refKind: 'resource', refId: x.resourceId })),
      ];
      // Rule 102 (stabilisation loop t2, N-1) — a line a card paid before the arrival is not asked again: the recap lists what is left of it.
      const prepaidLeft = withExistingLines
        ? { ...settledByKey(model.getMidStaySettledNotes(reservationId).filter((note) => note && note.beforeArrival)) }
        : {};
      const noteKeyOf = (x) => (x.refKind === 'custom'
        ? extraLineKey({ isCustom: true, description: x.title || x.description })
        : require('./extraSalesModel').keyOfLine(reservationId, x.refKind, x.lineId));
      // Rule 108 (loop t7 D7-1) — an offered paid line whose money a refund gave back is not put back: the dialog shows it offered, no toggle.
      const refundedKeys = withExistingLines
        ? new Set(paymentsPort.refundedLoweredLines(database, reservationId).map((line) => line.key)) : new Set();
      // Reception-role-checkin-only rule 18 (loop t8 A8-1) — for reception, an offered paid line whose money is owed back stays offered too.
      const owedKeys = lockOwedPaidLines && withExistingLines
        ? new Set(Object.keys(paymentsPort.owedBackByKey(database, reservationId))) : new Set();
      for (const x of extras) {
        // A line the fiche stamped at the arrival (the excess of a settled plan, loop t3 T3-4) is collected there whatever its routing flag.
        if ((Number(x.inComplement) !== 1 && x.collectAt !== 'arrival') || Number(x.sasArrivalOrigin || 0) === 1) continue;
        // Loop t3, T3-3 — the recap lists what the arrival complement collects: a line moved to the departure (its moment says so, its routing
        // stays) is collected there, never at the door.
        if (x.collectAt === 'departure') continue;
        if (!(Number(x.originalTotalPrice ?? x.totalPrice ?? 0) > 0)) continue;
        const storedOffered = Number(x.offered || 0) === 1;
        const hostsEvening = x.refKind === 'resource' && hosted.some((c) => c.lineId === Number(x.lineId));
        const noteKey = Object.keys(prepaidLeft).length ? noteKeyOf(x) : null;
        // …and a line at what it is worth once its own discount is taken (rule 39), as the complement collects it.
        const ownDiscount = storedOffered ? 0 : Number(x.discountCents || 0) / 100;
        const fullReal = round2(Math.max(0, (storedOffered ? (x.originalTotalPrice ?? x.totalPrice) : (x.totalPrice ?? x.originalTotalPrice))
          - ownDiscount - (hostsEvening ? eveningCentsOf(x.components) / 100 : 0)));
        const prepaid = !storedOffered && noteKey && prepaidLeft[noteKey] > 0 ? Math.min(fullReal, prepaidLeft[noteKey]) : 0;
        if (prepaid > 0) prepaidLeft[noteKey] = round2(prepaidLeft[noteKey] - prepaid);
        const real = round2(fullReal - prepaid);
        if (prepaid > 0 && real <= 0) continue;
        if (hostsEvening && real <= 0) continue;
        const key = x.refKind === 'custom' ? `custom:${Number(x.refId)}` : lineRefKey(x.refKind, x.refId, x.lineId, recapFirst[x.refKind]);
        const offerLocked = storedOffered && (refundedKeys.size || owedKeys.size) && (refundedKeys.has(noteKeyOf(x)) || owedKeys.has(noteKeyOf(x)));
        // Loop t9 A9-4 — a locked line reads as stored whatever the draft (a draft read before the line was offered); A9-2 — so does every line
        // of a collected complement: its lines cannot be offered from the SAS (sas-offer-complement-lines rule 12), nothing would be written.
        const offered = offerLocked || complementCollected ? storedOffered : isOffered(key, storedOffered);
        lines.push({
          key, group: 'existing', label: String(x.title || x.name || 'Prestation'),
          qty: Number(x.billedUnits || x.quantity || 1), unitPrice: round2(x.unitPrice),
          real, billed: offered ? 0 : real, offerable: !complementCollected, offered,
          ...(offerLocked ? { offerLocked: true } : {}),
        });
      }
      const extraGuestsReal = round2(r.extraGuestComplementSurcharge);
      if (extraGuestsReal > 0) {
        const count = Number(r.extraGuestComplementCount || 1);
        const storedGuestsOffered = Number(r.extraGuestSurchargeOffered || 0) === 1;
        const offered = complementCollected ? storedGuestsOffered : isOffered('extraGuests:0', storedGuestsOffered);
        // specs/sas/offer-whole-complement.md rule 8 — offering the added guests removes them: the line follows the removal gesture, not the flag.
        const removable = !complementCollected && restoredParty != null;
        const guestsOffered = removable ? removeAddedGuests === true : offered;
        lines.push({
          key: 'extraGuests:0', group: 'existing', label: `Voyageurs ajoutés · ${count} pers.`,
          qty: count, unitPrice: round2(extraGuestsReal / count), real: extraGuestsReal,
          billed: guestsOffered ? 0 : extraGuestsReal, offerable: !complementCollected, offered: guestsOffered, ...(removable ? { addedGuests: true } : {}),
        });
      }
      const taxAmount = round2(r.touristTaxInComplementAmount);
      if (taxAmount > 0) {
        // Rules 5-6 — the tax of the added people leaves with them (one gesture); any other tax is due to the commune, never offerable.
        const taxOfAdded = complementTaxIsAddition(r, taxAmount) && !complementCollected && restoredParty != null;
        const taxGone = taxOfAdded && removeAddedGuests === true;
        lines.push({
          key: taxOfAdded ? 'guests:tax' : null, group: 'existing', label: complementTaxIsAddition(r, taxAmount) ? ADDED_GUESTS_TAX_LABEL : 'Taxe de séjour', qty: 1, unitPrice: taxAmount,
          real: taxAmount, billed: taxGone ? 0 : taxAmount, offerable: taxOfAdded, offered: taxGone, ...(taxOfAdded ? { addedGuests: true } : (complementCollected ? {} : { reason: TAX_DUE_REASON })),
        });
      }

      // specs/sas/arrival-complement-gap-lines.md rule 6 — the auto-gap of a complement not collected yet, line by line, read-only here (lowering or offering
      // a gap line is the fiche's adjustment field): the recap names what the complement collects beyond the lines above.
      // specs/sas/offer-whole-complement.md rules 1, 5, 11 — each gap line is offerable (the added people's by their removal, the others by key).
      const storedGapKeys = storedGapKeysOf(r);
      const offeredGaps = new Set(offeredGapKeys !== undefined ? offeredGapKeys : storedGapKeys);
      const gapDetail = withExistingLines && !paid
        ? arrivalComplementDetailFromReservation(r, storedGapKeys.length ? { against: autoOfReservation(r) } : {}).detail : [];
      if (gapDetail.some((l) => GAP_KINDS.includes(l.kind))) {
        for (const l of gapDetail.filter((x) => GAP_KINDS.includes(x.kind) || x.kind === 'remainder')) {
          const offerable = isOfferableGapLine(l);
          const byRemoval = l.addedGuests === true;
          const gapOffered = offerable && (byRemoval ? removeAddedGuests === true : offeredGaps.has(l.key));
          lines.push({
            key: offerable ? l.key : null, group: 'existing', label: l.label, ...(l.detail ? { detail: l.detail, detailEn: l.detailEn } : {}), qty: l.qty, unitPrice: l.unitPrice,
            real: l.amount, billed: gapOffered ? 0 : l.amount, offerable, offered: gapOffered, ...(byRemoval ? { addedGuests: true } : {}), ...(!offerable && isTaxLine(l) ? { reason: TAX_DUE_REASON } : {}),
          });
        }
      }

      // Rule 58 — and what a closed installment plan leaves to the arrival, on the line the complement's detail names.
      const planRestLines = withExistingLines ? arrivalComplementDetailFromReservation(r).detail.filter((l) => l.kind === 'installmentRest' || l.kind === 'planTax') : [];
      for (const planRestLine of planRestLines) {
        lines.push({
          key: null, group: 'existing', label: planRestLine.label, ...(planRestLine.detail ? { detail: planRestLine.detail, detailEn: planRestLine.detailEn } : {}), qty: 1, unitPrice: planRestLine.amount,
          real: planRestLine.amount, billed: planRestLine.amount, offerable: false, offered: false,
        });
      }

      // What THIS run writes as SAS-origin rows, priced by the same resolvers the commit uses.
      const upsells = model.getSasUpsellOptions(reservationId, upsellCountsOf(intents));
      const equipmentArticles = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      const sasRows = database.prepare(`SELECT ro.optionId, ro.totalPrice, ro.billedUnits, ro.unitPrice, COALESCE(ro.offered, 0) AS offered, o.title, ro.sasSessionUnits
        FROM reservation_options ro LEFT JOIN read_options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND COALESCE(ro.sasArrivalOrigin, 0) = 1`).all(reservationId)
        .map((x) => ({ ...x, session: x.sasSessionUnits == null ? equipmentArticles.has(Number(x.optionId)) : Number(x.sasSessionUnits) > 0 }));
      // The upsell's stored row is the article's SAS row that is not the sessions' sale.
      const storedRow = (optionId) => (optionId == null ? null : sasRows.find((x) => Number(x.optionId) === Number(optionId) && !x.session) || null);
      const upsellIds = upsellIdsOf(upsells);
      const outcomes = Object.fromEntries(SAS_UPSELL_NAMES.map((name) => [name, upsellOutcome({
        offer: upsells[name], stored: storedRow(upsells[name].optionId), wanted: intents[name].wanted, offered: intents[name].offered,
      })]));
      const sales = Array.isArray(soldOptions) ? model.resolveSasOptionSales(reservationId, soldOptions) : null;
      const soldLines = sales
        ? sales.map((l) => ({ optionId: Number(l.optionId), label: l.title, qty: Number(l.billedUnits), unitPrice: round2(l.unitPrice), total: round2(l.totalPrice), moments: Array.isArray(l.cardOccurrences) ? l.cardOccurrences.length : null, servedPersons: l.servedPersons }))
        : sasRows.filter((x) => !upsellIds.has(Number(x.optionId)) || x.session).map((x) => ({
          optionId: Number(x.optionId), label: x.title || 'Prestation', qty: Number(x.billedUnits || 1), unitPrice: round2(x.unitPrice), total: round2(x.totalPrice), moments: null, servedPersons: null,
        }));
      const newOptionSum = round2(SAS_UPSELL_NAMES.reduce((sum, name) => sum + outcomes[name].total, 0) + soldLines.reduce((s, l) => s + l.total, 0));
      const itemsSum = round2([...items, ...hosted].filter((i) => !i.offered).reduce((s, i) => s + i.amount, 0));

      // The recap's « + » lines, in the order the dialog has always shown them.
      const itemLine = (i, group) => ({
        key: group === 'plugin' ? null : (i.key || null), group, label: i.label,
        qty: Number(i.qty || 1), unitPrice: round2(i.unitPrice ?? i.amount),
        real: i.amount, billed: i.offered ? 0 : i.amount, offerable: group !== 'plugin' && Boolean(i.key), offered: i.offered,
      });
      for (const i of items.filter((x) => !x.sasLineKey && String(x.key || '').startsWith('bed:'))) lines.push(itemLine(i, 'added'));
      const upsellLine = (key, label, offer, outcome) => {
        if (outcome.action !== 'write' && outcome.action !== 'keep') return;
        lines.push({
          key, group: 'added', label, qty: Number(offer.billedUnits || 1) || 1, unitPrice: round2(offer.unitPrice),
          real: outcome.real, billed: outcome.offered ? 0 : outcome.real, offerable: true, offered: outcome.offered,
        });
      };
      SAS_UPSELL_NAMES.forEach((name) => upsellLine(name, upsellLabelOf(name, upsells[name]), upsells[name], outcomes[name]));
      for (const l of soldLines) {
        lines.push({
          key: null, group: 'added', optionId: l.optionId, moments: l.moments, servedPersons: l.servedPersons, label: l.label, qty: l.qty, unitPrice: l.unitPrice,
          real: l.total, billed: l.total, offerable: false, offered: false,
        });
      }
      for (const i of [...items, ...hosted].filter((x) => x.sasLineKey && x.amount > 0)) lines.push(itemLine(i, 'plugin'));
      for (const i of items.filter((x) => !x.sasLineKey && !String(x.key || '').startsWith('bed:'))) lines.push(itemLine(i, 'kept'));

      const addedBilled = round2(itemsSum + newOptionSum);
      if (paid) {
        // A collected complement never moves (specs/sas/frozen-complement-trusts-client.md): what the run adds
        // is collected apart — the recap's « encaisser le supplément » warning.
        const stored = round2(row.complementAmount);
        // specs/sas/sas-breakfast-and-catering-upsell.md rule 17 (audit R26 H1) — the sale would ride the end-of-stay complement, which
        // freezes once collected: one collected outside the departure SAS takes no sale that adds money.
        // Rules 34-35 — what this run ADDS to the end-of-stay complement beyond what the collected complement holds (and the
        // end-of-stay detail already carries) per key, for sales, upsells and custom items alike: the very amount the commit writes.
        const routing = frozenRouting(reservationId, sasLinesAfter(reservationId, {
          upsells, intents, sales, items,
        }));
        // specs/sas/sas-breakfast-and-catering-upsell.md rule 17 (audit R26 H1) — the lines ride the end-of-stay complement, which
        // freezes once collected: one collected outside the departure SAS takes no run that adds money.
        // For the CHECK-IN, an end-of-stay complement collected by the departure SAS is just as closed: its amount is frozen, so
        // a line routed there would be billed nowhere and one taken out would leave finalPrice below what was collected.
        const eosRow = database.prepare('SELECT endOfStayComplementPaid, endOfStayComplementPaidCash FROM reservations WHERE id = ?').get(reservationId) || {};
        const endOfStayCollected = Number(eosRow.endOfStayComplementPaid || 0) === 1 || Number(eosRow.endOfStayComplementPaidCash || 0) === 1;
        const saleRaisesCollectedEndOfStay = routing.added > 0 && endOfStayCollected;
        const removesFromCollectedEndOfStay = routing.shrinks && endOfStayCollected;
        return {
          paid, override, lines, items, hosted, sales, upsells, existingTotal: stored, addedTotal: addedBilled, saleRaisesCollectedEndOfStay, removesFromCollectedEndOfStay,
          engineAfter: stored, arrivalComplementTotal: stored, supplementOutsideComplement: routing.added, adjusted: null,
        };
      }
      const { delta } = planOfferedComplementExtras(reservationId, offeredExtras, { skipSasOrigin: true });
      const priorCustom = round2(database.prepare(
        'SELECT COALESCE(SUM(CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END), 0) AS s FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1',
      ).get(reservationId).s);
      const priorSum = round2(priorCustom + sasRows.reduce((s, x) => s + Number(x.totalPrice || 0), 0));
      const arithmetic = arrivalComplementAfter({
        stored: Number(row.complementAmount || 0), offerDelta: delta, override, priorSum, added: addedBilled,
      });
      // Rule 90.1 — the totals are the commit's own: its write played inside a transaction rolled back, the complement read from the
      // stored row it leaves. Only a model without the engine keeps the arithmetic.
      let after = arithmetic;
      // Rule 117 (loop t8 S8-1) — the acompte and the solde the commit leaves (rules 109, 118 move them with the paid lines it bills again or
      // offers): the « Séjour à régler » the recap shows and the commit marks paid. Null without the engine: the stored ones stand.
      let stayAfter = null;
      let planCredits = null;
      if (arrivalComplementEngine) {
        const ROLLBACK = Symbol('arrival-plan');
        try {
          database.transaction(() => {
            const written = writeArrivalComplement(reservationId, {
              items, hosted, sales, upsells, offeredExtras, intents, arithmetic: arithmetic.engineAfter, offeredGapKeys, removeAddedGuests: removeAddedGuests === true, preview: true,
            });
            after = { engineAfter: written.engineAfter, stored: written.stored, existingTotal: Math.max(0, round2(written.engineAfter - addedBilled)) };
            stayAfter = database.prepare('SELECT depositAmount, balanceAmount FROM reservations WHERE id = ?').get(reservationId) || null;
            // Loop t9 A9-1 — the rule-104 credit THIS plan takes (a sale paid by note money owed back): read on the row the commit leaves, so
            // the recap's « Déjà réglé » line explains the complement the plan asks, not the stored one.
            try {
              planCredits = (require('../utils/extraSale').saleDetailOf(reservationId) || {}).credits || null;
            } catch {
              planCredits = null;
            }
            throw ROLLBACK;
          })();
        } catch (err) {
          if (err !== ROLLBACK && !(err && err.stayUnavailable)) throw err;
        }
      }
      return {
        paid,
        override,
        lines,
        items,
        hosted,
        sales,
        upsells,
        existingTotal: after.existingTotal,
        addedTotal: addedBilled,
        engineAfter: after.engineAfter,
        arrivalComplementTotal: after.stored,
        stayAfter: stayAfter ? { depositAmount: Number(stayAfter.depositAmount || 0), balanceAmount: Number(stayAfter.balanceAmount || 0) } : null,
        credits: planCredits,
        supplementOutsideComplement: 0,
        addedGuestsRemoval: restoredParty ? { adults: restoredParty.removedAdults, others: restoredParty.removedOthers, text: removalText(restoredParty, { future: true }) } : null,
        adjusted: override != null && round2(after.stored) !== round2(after.engineAfter)
          ? { amount: after.stored, engineAmount: after.engineAfter } : null,
      };
    },
    // Single commit for the arrival SAS. `complementItems` = [{ label, amount }] (missing linen
    // elements + optionally the cleaning charge). Written as custom options inComplement=1 +
    // sasArrivalOrigin=1. Re-openable SAS: a re-commit REPLACES the SAS-origin complement lines
    // instead of appending (complementAmount adjusted by new − previous SAS sum), so it never
    // double-charges (specs/sas/reopen-completed-sas.md §4). A paid complement stays frozen.
    // Same itemisation from a reservation the caller already loaded (`getByIdWithDetails` shape).
    arrivalComplementDetailOf(reservation, options = {}) {
      return arrivalComplementDetailFromReservation(reservation, options);
    },
    // specs/sas/arrival-complement-gap-lines.md rule 12 — the lines of a closed plan's rest of `rest` euros, for the sale detail's e-mail path.
    installmentRestLinesOf(row, rest, taxEuros) {
      const r = row.id != null ? model.getByIdWithDetails(row.id) : null;
      return installmentRestLines({ ...row, ...(r ? { installmentsBookedTaxCents: r.installmentsBookedTaxCents, nights: r.nights } : {}) }, rest, taxEuros);
    },
    // specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rule 6 — itemise the arrival complement so
    // the departure SAS can recall it line-by-line.
    buildArrivalComplementDetail(reservationId, options = {}) {
      const r = model.getByIdWithDetails(reservationId);
      if (!r) return { amount: 0, paid: 0, detail: [] };
      return arrivalComplementDetailFromReservation(r, options);
    },
    /**
     * The departure SAS plan (specs/sas/sas-departure-recap-server-side.md §3.1): every recap line, the
     * end-of-stay complement and the recalled arrival complement as this run leaves them. PURE READ —
     * the preview calls it on a draft, `commitDepartureSas` calls it at the start of its transaction and
     * writes what it says. One computation, two callers: they cannot diverge.
     *
     * `input` is the commit's own input: `endOfStayComplementDetail` (the resolved lines, real totals in
     * `amount`), `extinguisherSealOkAtDeparture` / `extinguisherCharges` (intent, priced here),
     * `offeredArrivalExtras` (authoritative refs, honoured only while the arrival is recalled).
     * `withLines: false` skips the itemised recalled lines (the commit never renders them).
     */
    planDepartureSas(reservationId, input = {}, { withLines = true, lockOwedPaidLines = false } = {}) {
      const {
        endOfStayComplementDetail = null, extinguisherSealOkAtDeparture, extinguisherCharges, offeredArrivalExtras, offeredGapKeys, removeAddedGuests,
      } = input;
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return null;

      // Rule 3 of defer-arrival-complement-to-checkout.md — a cleaning already sold is never billed again,
      // whatever the caller sends, and a ménage line stored by an earlier run is dropped. Nor on a channel
      // that forbids billing an undone chore (specs/platforms/airbnb-no-checkout-chores.md rules 7–8).
      const cleaningSold = model.isCleaningSoldForReservation(reservationId) || isChoreFreeChannel(row.platform);
      // Rule 4 — what a collected end-of-stay complement already holds is paid: its lines keep their toggle off and the state they were paid in.
      const paidLines = paidLinesOf(endOfStayCollectedElsewhere(row), parseDetailLines(row.endOfStayComplementDetail));
      const base = (Array.isArray(endOfStayComplementDetail) ? endOfStayComplementDetail : [])
        .filter((l) => !(cleaningSold && String((l && l.label) || '').trim() === END_OF_STAY_CLEANING_LABEL))
        .map((l) => ({ lineKey: l.lineKey, stored: storeLine(l), carried: Boolean(l.source), extinguisher: false }));
      // Server-priced extinguisher lines: only when the extinguisher is NOT in good condition and a
      // quantity is requested; the price is read from repair_amounts, a 0 € or 0-qty tariff makes no line.
      const extinguisher = [];
      if (extinguisherSealOkAtDeparture !== undefined && !extinguisherSealOkAtDeparture && Array.isArray(extinguisherCharges)) {
        const priceStmt = database.prepare('SELECT label, price FROM repair_amounts WHERE repairKey = ?');
        for (const charge of extinguisherCharges) {
          const repairKey = String((charge && charge.repairKey) || '').trim();
          const qty = Math.max(0, Math.floor(Number(charge && charge.qty) || 0));
          if (!repairKey || qty <= 0) continue;
          const tariff = priceStmt.get(repairKey);
          if (!tariff) continue;
          const unitPrice = Math.max(0, Number(tariff.price) || 0);
          const lineAmount = round2(unitPrice * qty);
          if (lineAmount <= 0) continue;
          extinguisher.push({
            lineKey: `ext:${repairKey}`,
            stored: (paidLines.has(tariff.label) ? paidLines.get(tariff.label) : charge && charge.offered)
              ? { repairKey, label: tariff.label, qty, unitPrice, amount: 0, offered: 1, originalAmount: lineAmount }
              : { repairKey, label: tariff.label, qty, amount: lineAmount },
            carried: false,
            extinguisher: true,
            unitPrice,
          });
        }
      }
      const written = [...base, ...extinguisher];
      const detail = written.map((w) => w.stored);

      // The end-of-stay complement, through the very reconciliation the write point runs.
      const kept = written.filter((w) => keepRealLines([w.stored]).length === 1);
      const endOfStayOverride = readEndOfStayOverride(reservationId);
      const reconciled = reconcileEndOfStayLines({ lines: keepRealLines(detail), override: endOfStayOverride });

      const isStoredLine = (w) => String(w.lineKey || '').startsWith('stored:');
      const rank = (w) => {
        if (w.extinguisher) return 2;
        if (w.carried) return 1;
        return isStoredLine(w) ? 3 : 0;
      };
      const groupOf = (w) => {
        if (w.extinguisher) return 'extinguisher';
        return isStoredLine(w) ? 'stored' : 'endOfStay';
      };
      const lineOf = (w) => {
        const real = realOfStoredLine(w.stored);
        const offered = Number(w.stored.offered || 0) === 1;
        return {
          key: w.lineKey || null,
          group: groupOf(w),
          label: w.stored.label,
          qty: Number(w.stored.qty || 1),
          unitPrice: round2(w.unitPrice != null ? w.unitPrice : w.stored.unitPrice),
          real,
          billed: offered ? 0 : real,
          // specs/sas/offer-whole-complement.md rule 4 — a collected end-of-stay complement is closed.
          offerable: Boolean(w.lineKey) && !paidLines.has(String(w.stored.label || '').trim()),
          offered,
        };
      };
      const lines = kept
        .map((w, i) => ({ w, i }))
        .sort((a, b) => rank(a.w) - rank(b.w) || a.i - b.i)
        .map(({ w }) => lineOf(w));
      const extinguisherTotal = round2(lines.filter((l) => l.group === 'extinguisher').reduce((s, l) => s + l.billed, 0));
      const endOfStayAdjusted = endOfStayOverride != null && round2(reconciled.amount) !== round2(reconciled.real)
        ? { amount: reconciled.amount, engineAmount: reconciled.real } : null;
      // An adjustment with no real line behind it would leave the total on no line at all: it then gets
      // its own, not offerable (rule 24). With real lines the note under the total says it.
      if (endOfStayAdjusted && lines.length === 0 && reconciled.amount > 0) {
        lines.push({
          key: null, group: 'adjustment', label: 'Ajustement', qty: 1, unitPrice: reconciled.amount,
          real: reconciled.amount, billed: reconciled.amount, offerable: false, offered: false,
        });
      }

      // The recalled arrival complement (rule 11): only while something is still owed on it.
      const recalls = isRecalled({ amount: row.complementAmount, paid: row.complementPaid });
      const offeredRefs = recalls && Array.isArray(offeredArrivalExtras) ? offeredArrivalExtras : undefined;
      let recall = null;
      let recalledLines = [];
      let arrivalAdjusted = null;
      let removal = null;
      if (recalls) {
        // specs/sas/offer-whole-complement.md rules 4-5 — the gap gestures played on the stay and rolled back: the complement they leave is what the recap totals.
        let stored = row.complementAmount;
        let storedOverride = row.complementAmountOverride;
        if (offeredGapKeys !== undefined || removeAddedGuests === true) {
          const ROLLBACK = Symbol('departure-gaps');
          try {
            database.transaction(() => {
              applyOfferedGaps(reservationId, { keys: offeredGapKeys, removeGuests: removeAddedGuests === true, preview: true });
              ({ complementAmount: stored, complementAmountOverride: storedOverride } = database.prepare('SELECT complementAmount, complementAmountOverride FROM reservations WHERE id = ?').get(reservationId));
              throw ROLLBACK;
            })();
          } catch (err) {
            if (err !== ROLLBACK) throw err;
          }
        }
        const restored = restoredPartyOf({ ...row, complementGapBasis: (model.getByIdWithDetails(reservationId) || {}).complementGapBasis });
        removal = restored ? { adults: restored.removedAdults, others: restored.removedOthers, text: removalText(restored, { future: true }) } : null;
        const { delta } = planOfferedComplementExtras(reservationId, offeredRefs);
        const override = storedOverride != null ? Number(storedOverride) : null;
        const after = recalledArrivalAfter({ stored, delta, override });
        const keyOf = detailRefKeyOf(reservationId);
        const wanted = offeredRefs
          ? new Set(offeredRefs.filter((x) => x && x.kind && x.id != null).map(keyOf))
          : null;
        if (withLines) {
          // Rule 108 (loop t7 D7-1) — the recalled line whose money a refund gave back stays offered, no toggle.
          const refundedKeys = new Set(paymentsPort.refundedLoweredLines(database, reservationId).map((line) => line.key));
          // Reception-role-checkin-only rule 18 (loop t8 A8-1) — for reception, a recalled paid line whose money is owed back stays offered too.
          if (lockOwedPaidLines) {
            for (const key of Object.keys(paymentsPort.owedBackByKey(database, reservationId))) refundedKeys.add(key);
          }
          const refundedRef = (ref) => Boolean(ref && ref.lineId != null && refundedKeys.size
            && refundedKeys.has(ref.kind === 'custom' ? null : require('./extraSalesModel').keyOfLine(reservationId, ref.kind, ref.lineId)));
          const storedGaps = storedGapKeysOf(row);
          const offeredGaps = new Set(offeredGapKeys !== undefined ? offeredGapKeys : storedGaps);
          recalledLines = model.buildArrivalComplementDetail(reservationId, { includeOffered: true, withLineIds: true, ...(storedGaps.length ? { against: autoOfReservation(row) } : {}) }).detail.map((l) => {
            // Rules 1, 5, 6 — a gap line is offerable by its key (the added people's by their removal), a tax of the commune is not.
            const gapKey = GAP_KINDS.includes(l.kind) || l.kind === 'remainder' ? (isOfferableGapLine(l) ? l.key : null) : null;
            // Rule 8 — the platform « Voyageurs ajoutés » line is the removal gesture too, once the people can leave.
            const platformGuests = restored != null && l.ref && l.ref.kind === 'extraGuests';
            const byRemoval = (gapKey != null && l.addedGuests === true) || platformGuests;
            const key = gapKey || (l.ref ? keyOf(l.ref) : null);
            const real = realOfStoredLine(l);
            const offered = byRemoval ? removeAddedGuests === true : gapKey != null ? offeredGaps.has(gapKey) : Boolean(key) && (wanted ? wanted.has(key) : Number(l.offered || 0) === 1);
            return {
              ...(l.detail ? { detail: l.detail, detailEn: l.detailEn } : {}),
              ...(byRemoval ? { addedGuests: true } : {}),
              ...(!key && isTaxLine(l) ? { reason: TAX_DUE_REASON } : {}),
              key,
              group: 'recalled',
              label: l.label,
              qty: Number(l.qty || 1),
              unitPrice: round2(l.unitPrice),
              real,
              billed: key ? (offered ? 0 : real) : round2(l.amount),
              offerable: Boolean(key),
              offered,
              ...(Number(l.offered || 0) === 1 && refundedRef(l.ref) ? { offerLocked: true } : {}),
            };
          });
        }
        recall = { shown: true, framing: lines.length > 0 ? 'merged' : 'alone', total: after.total };
        if (after.adjusted) arrivalAdjusted = { amount: after.total, engineAmount: after.engineAmount };
      }
      const paid = Number(row.endOfStayComplementPaid || 0) === 1;
      return {
        detail,
        offeredRefs,
        // specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 11 (audit R26 H1) — collected outside this SAS and raised by
        // this run: the controller refuses it, nothing claims the rise otherwise.
        raisesCollectedEndOfStay: endOfStayCollectedElsewhere(row)
          && round2(reconciled.amount) > round2(Number(row.endOfStayComplementAmount || 0)),
        lines: [...lines, ...recalledLines],
        endOfStayTotal: reconciled.amount,
        extinguisherTotal,
        recall,
        grandTotal: round2(reconciled.amount + (recall ? recall.total : 0)),
        addedGuestsRemoval: removal,
        endOfStayPaid: paid
          ? { date: row.endOfStayComplementPaidDate || null, cash: Number(row.endOfStayComplementPaidCash || 0) === 1 }
          : null,
        midStaySettled: round2(model.getMidStaySettledNotes(reservationId).reduce((s, n) => s + (Number(n && n.total) || 0), 0)),
        adjusted: endOfStayAdjusted || arrivalAdjusted ? { endOfStay: endOfStayAdjusted, arrival: arrivalAdjusted } : null,
      };
    },
  };}

module.exports = { build };
