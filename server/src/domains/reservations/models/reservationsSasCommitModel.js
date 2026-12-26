/**
 * The arrival and departure SAS commits and the contribution capture they share.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const paymentsPort = require('../ports/payments');
const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { usableNumber } = require('../../catalogue/utils/lineInputBounds');
const { cautionDefaultOf } = require('../../catalogue/utils/stayComposers');
const { extraLineKey, buildMidStayLine, storedMidStayLines } = require('../../pricing/utils/midStayExtras');
const { stampComplementPaidSplit } = require('../utils/complementPaidSplit');
const { bucketStates } = require('../../pricing/utils/reservationSettlement');
const { resolveStayPayment } = require('../utils/stayPayment');
const { serialiseGroup, parseGroup } = require('../../pricing/utils/arrivalPaymentGroup');
const clearContribsOnUnflip = (...args) => paymentsPort.clearContribsOnUnflip(...args);
const captureBucketSplit = (...args) => paymentsPort.captureBucketSplit(...args);
const { SAS_UPSELL_NAMES, anyUpsellDecided, clearArrivalPaymentAdjustment, markEndOfStayPaidAtDeparture, retireSettledLinksOf, settledByThisSas, traceGroupDissolved, upsellCountsOf, upsellIdsOf, upsellIntentsOf } = require('./reservationsModelShared');

function build(ctx) {
  const { applyOfferedComplementExtras, applyOfferedGaps, applyUpsell, billedLinesOf, database, frozenRouting, model, moveFinalPriceBy, persistBreakfastTime, persistComplementDeferred, rewriteSasCustomItems, runNamingPaidOffers, sasCustomRowsOf, sasLinesAfter, sasOptionRowsOf, writeArrivalComplement, writeEndOfStayDetail, writeSoldOptions } = ctx;

  return {
    /**
     * Per-bucket contribution snapshot for a stay settled at the door — the SAS stay payment and
     * « Encaisser en une fois » (specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 13, revised
     * 2026-08-30; specs/payments/reservation-payment-ledger.md rule 42).
     *
     * Never aborts the commit: on a booking whose stored solde no longer matches today's engine — most
     * OTA stays, a stay priced under an earlier rule — the engine split fails its conservation check,
     * and the bucket then gets the stored-amount split, the fallback every capture path shares. (Leaving
     * it with no split, as before, was NOT the legacy attribution once the acompte had captured: the
     * export takes the per-line path for the whole reservation and booked such a solde entirely on the
     * tourist-tax account — production stay 22224, June 2026.)
     */
    captureStayContribs(reservationId, bucket) {
      const outcome = captureBucketSplit({ db: database, reservation: model.getRow(reservationId), bucket });
      // eslint-disable-next-line no-console
      if (outcome !== 'captured') console.warn(`[sas-stay-payment] ${bucket} of reservation ${reservationId}: ${outcome === 'stored' ? 'split on the stored amounts' : outcome === 'legacy' ? 'left on the stored-money path' : 'no split'}`);
      return outcome === 'captured';
    },
    commitArrivalSas(reservationId, {
      cautionReceived, cautionWaived, complementItems = [],
      breakfastTime, breakfastCoffee, breakfastTea, breakfastChocolate, breakfastMilk,
      breakfastPastries, breakfastCereals, breakfastBread, breakfastNote,
      departureHandoverNote, extinguisherSealOkAtArrival,
      complementSettled, complementPaidCash, complementPending,
      // specs/payments/single-payment-at-check-in.md §3.2 — the guest handed over ONE payment covering the
      // stay AND the complement. INTENT only: the server records which buckets it actually settled
      // and what they came to, so the group can never claim a collection that did not happen.
      groupArrivalPayment,
      // specs/sas/collect-stay-payment-at-check-in.md §3.3 — the SÉJOUR itself settled at the door
      // (a last-minute stay arrives unpaid). Tri-state like the caution: `undefined` = the step never
      // ran → the acompte / solde are left exactly as they are.
      stayPaid, stayPaidCash,
      // specs/payments/cheque-planned-bank-date.md rules 6, 10 — `stayPaidByCheque` marks the installments collected « chèque »;
      // `keptBuckets`, paid by a recorded cheque, are not written.
      stayPaidByCheque = false, keptBuckets = [],
      // specs/sas/sas-upsells-activate-catalogue-option.md §3.1 rule 4 — the two upsells are sent as
      // INTENT (booleans); the server resolves the option + its price. Tri-state, like the caution.
      cleaningAdded, bathLinenAdded,
      // specs/linen/bathrobe-stay-option.md rules 6, 10 — the third upsell and the counts of the two linen ones (people served, units).
      bathrobeAdded, bathrobeCount, bathLinenPersons,
      // specs/sas/sas-breakfast-and-catering-upsell.md §3.3 — the breakfast + « Restauration » prestations
      // sold at check-in, as INTENT: `[{ optionId, occurrences }]` (card option) or
      // `[{ optionId, units }]`. `undefined` = the sale steps never ran → nothing is touched.
      soldOptions,
      // specs/sas/sas-offer-complement-lines.md §3.2 — gestes commerciaux decided on the recap:
      // `offeredExtras` is the authoritative offered set of the PRE-EXISTING in-complement lines,
      // `cleaningOffered` / `bathLinenOffered` bill the upsell 0 € while still activating its option
      // (so the laundry + the linen stock keep counting it), and each `complementItems` entry carries
      // its own `offered` flag.
      offeredExtras, cleaningOffered, bathLinenOffered, bathrobeOffered,
      // specs/sas/offer-whole-complement.md §4.3 — the gap lines offered by key (`undefined` = leave as is), and the added people taken off the stay.
      offeredGapKeys, removeAddedGuests,
      // specs/plugins/plugins-phase-3c-hourly-resources.md rule 6 — what the plugins' steps write, each a
      // `(db) => void` already validated by the controller. They run inside this transaction, so a
      // throwing one rolls the whole commit back.
      pluginWrites = [],
      // Loop t6 S6-4 — the operator confirmed the trop-perçu of a paid line offered on the recap (409 OVERPAID first).
      forceOverpayment = false,
      // Reception-role-checkin-only rule 18 (loop t8 A8-1) — a reception commit never bills again a paid line whose money is owed back.
      holdOwedLines = false,
    } = {}) {
      // Clamp drink/food counts to non-negative integers (authoritative server-side validation).
      // The SAS controller refuses a bad count first; a direct caller gets a throw, never an Infinity stored
      // (specs/sas/sas-departure-recap-server-side.md rule 30).
      const usableCount = (v) => {
        const n = Number(v) || 0;
        if (!usableNumber(n)) throw Object.assign(new Error('Quantité invalide.'), { status: 400, code: 'INVALID_QUANTITY' });
        return n;
      };
      const clampCount = (v) => (v === undefined ? undefined : Math.max(0, Math.round(usableCount(v))));
      // Bread is counted in baguettes with half steps (specs/sas/sas-breakfast-bread-and-push.md rule 2).
      const clampHalf = (v) => (v === undefined ? undefined : Math.max(0, Math.round(usableCount(v) * 2) / 2));
      // Rules 23, 104, 105 (loop t6 S6-4) — the SAS commit is a save of the stay: a paid line it offers is judged like the fiche and the line API.
      const paidLines = paymentsPort.beginPaidLines(database, reservationId);
      const tx = database.transaction(() => {
        const today = localTodayIso();
        // specs/sas/sas-arrival-total-server-side.md rule 2 — the plan is read BEFORE any write, by the very
        // function the preview calls; everything below executes it and recomputes nothing.
        const intents = upsellIntentsOf({
          cleaningAdded, cleaningOffered, bathLinenAdded, bathLinenOffered, bathLinenPersons, bathrobeAdded, bathrobeOffered, bathrobeCount,
        });
        const plan = model.planArrivalSas(reservationId, {
          complementItems, cleaningAdded, bathLinenAdded, cleaningOffered, bathLinenOffered, bathLinenPersons, bathrobeAdded, bathrobeOffered, bathrobeCount, soldOptions, offeredExtras, offeredGapKeys, removeAddedGuests,
        }, { withExistingLines: false });
        const billedBefore = billedLinesOf(reservationId);
        const reopened = Boolean(database.prepare('SELECT arrivalSasDoneAt FROM reservations WHERE id = ?').get(reservationId)?.arrivalSasDoneAt);
        // Mark the arrival SAS done (refreshed on every re-commit; the planning button stays a
        // clickable ✓ so the SAS can be re-opened — specs/sas/reopen-completed-sas.md §3 rule 1 & 7).
        database.prepare("UPDATE reservations SET arrivalSasDoneAt = datetime('now'), updatedAt = datetime('now') WHERE id = ?").run(reservationId);

        // Breakfast composition + hour (specs/sas/sas-breakfast-and-handover-note.md). breakfastTime '' /
        // invalid → NULL (= fall back to the option default). Counts default 0 when omitted.
        // Single write path with the fiche (specs/sas/sas-breakfast-time-applies.md §3 rule 2): the hour
        // lands on the reservation AND on the stay's breakfast occurrences, which is what the planning
        // card and the push notice actually read.
        persistBreakfastTime(reservationId, { breakfastTime });
        database.prepare(`UPDATE reservations SET
            breakfastCoffee = ?, breakfastTea = ?, breakfastChocolate = ?, breakfastMilk = ?,
            breakfastPastries = ?, breakfastCereals = ?, breakfastBread = ?, breakfastNote = ?,
            updatedAt = datetime('now') WHERE id = ?`)
          .run(
            clampCount(breakfastCoffee) || 0,
            clampCount(breakfastTea) || 0,
            clampCount(breakfastChocolate) || 0,
            clampCount(breakfastMilk) || 0,
            clampCount(breakfastPastries) || 0,
            clampCount(breakfastCereals) || 0,
            clampHalf(breakfastBread) || 0,
            (breakfastNote && String(breakfastNote).trim()) || null,
            reservationId,
          );

        // Handover note authored at arrival, surfaced at departure. Empty → NULL.
        database.prepare("UPDATE reservations SET departureHandoverNote = ?, updatedAt = datetime('now') WHERE id = ?")
          .run((departureHandoverNote && String(departureHandoverNote).trim()) || null, reservationId);

        // Fire-extinguisher seal baseline at arrival (specs/options/extinguisher-seal-and-repair-amounts.md):
        // default-present (the client sends 1 unless flagged missing). Recorded only; never bills here.
        if (extinguisherSealOkAtArrival !== undefined) {
          database.prepare("UPDATE reservations SET extinguisherSealOkAtArrival = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(extinguisherSealOkAtArrival ? 1 : 0, reservationId);
        }

        // Caution received — faithful, reversible edit (specs/sas/reopen-completed-sas.md §6). `undefined`
        // (the caution step wasn't shown this run) leaves the marker untouched; true sets it (keeping
        // the first date via COALESCE); false clears the marker AND its date.
        if (cautionReceived !== undefined) {
          if (cautionReceived) {
            // specs/payments/caution-live-from-property.md §3 rule 2 — freeze the live property caution into the
            // reservation at the moment of receipt, so the collected amount never moves afterwards.
            // specs/payments/reservation-payment-ledger.md rule 71 (audit R39-DB-L1) — only on that flip: a caution already
            // received is never received again (rule 38), so a stale SAS tab leaves its amount and dates alone.
            // Composed-stay-guest-lifecycle rule 7 — a composed stay freezes the sum of its properties' cautions, not the lead's.
            database.prepare("UPDATE reservations SET cautionReceived = 1, cautionReceivedDate = COALESCE(cautionReceivedDate, ?), cautionAmount = COALESCE(?, (SELECT defaultCautionAmount FROM read_properties WHERE id = reservations.propertyId)), cautionWaived = 0, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0")
              .run(today, cautionDefaultOf(database, reservationId), reservationId);
          } else {
            // specs/payments/reservation-payment-ledger.md rule 14 (audit R38-DB-L1) — as on the PATCH, undoing the receipt
            // undoes the return too: a caution is never « restituée » while « non reçue ».
            database.prepare("UPDATE reservations SET cautionReceived = 0, cautionReceivedDate = NULL, cautionReturned = 0, cautionReturnedDate = NULL, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
          }
        }

        // « Non » on the caution page (arrival-departure-sas.md rule 31): only while no caution is held.
        if (cautionWaived !== undefined) {
          database.prepare("UPDATE reservations SET cautionWaived = ?, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0")
            .run(cautionWaived ? 1 : 0, reservationId);
        }

        for (const write of pluginWrites) write(database);

        // Arrival complement — REPLACE the SAS-origin lines (specs/sas/reopen-completed-sas.md §4 rule 4): a re-run changes the rows a prior
        // run of THIS SAS created (sasArrivalOrigin=1) instead of appending, so re-opening never double-counts. A paid complement is frozen.
        const items = plan ? plan.items : [];
        const compRow = database.prepare('SELECT complementAmount, complementPaid FROM reservations WHERE id = ?').get(reservationId);
        // specs/sas/sas-breakfast-and-catering-upsell.md §3.3 — the prestations the two sale steps sold,
        // priced server-side by the plan. `null` = the steps never ran (tri-state, like the upsell
        // booleans) → the reservation's SAS-sold options are left exactly as they are.
        const sales = plan ? plan.sales : null;
        // The ménage / linge de toilette own their own booleans — the generic writer must never
        // remove a row it doesn't manage.
        const upsells = plan ? plan.upsells : model.getSasUpsellOptions(reservationId, upsellCountsOf(intents));
        const upsellOptionIds = upsellIdsOf(upsells);
        // Keys the frozen branch must NOT fold into the arrival baseline (they are mid-stay sales).
        let midStaySaleKeys = [];
        // specs/sas/sas-offer-complement-lines.md rule 12 (loop t9 A9-2) — a collected complement's lines cannot be offered from the SAS: the plan
        // shows them as stored, not offerable, and the commit writes no « Offrir » on them.
        if (compRow && Number(compRow.complementPaid || 0) !== 1) {
          // Rule 90.1 — the very write the plan played and rolled back: the gestes commerciaux on the pre-existing lines
          // (specs/sas/sas-offer-complement-lines.md §3.3), the SAS-origin rows replaced, the complement the engine gives them.
          writeArrivalComplement(reservationId, {
            items, hosted: plan.hosted, sales, upsells, offeredExtras, intents, arithmetic: plan.engineAfter, offeredGapKeys, removeAddedGuests: removeAddedGuests === true,
          });
        } else if (compRow && (sales || items.length > 0 || anyUpsellDecided(intents)
          || database.prepare('SELECT 1 FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1').get(reservationId))) {
          // The arrival complement is already collected, and a collected complement never moves again
          // (specs/sas/frozen-complement-trusts-client.md). Selling now is therefore a sale made DURING the
          // stay: the option is still written — it has to be prepared, planned and counted — but its
          // money takes the mid-stay route, i.e. the end-of-stay complement, collectable on the spot
          // with a « note » or at check-out (specs/sas/mid-stay-notes.md). Capturing the baseline first is
          // what makes the sale (and only the sale) stand above it. The ménage, the linge de toilette and the custom items
          // (linen pieces, a plugin's supplements) go the same way (rule 35): their rows are written, and only what they
          // bill beyond what the collected complement holds for their key rides the end-of-stay complement (rule 34).
          model.captureArrivalExtrasBaseline(reservationId);
          // Which SAS-origin lines were already there, so a re-run that drops one takes its money back out (the keys are
          // read BEFORE the rows are rewritten).
          const previousKeys = new Set([
            ...sasOptionRowsOf(reservationId).map((r) => r.key),
            ...sasCustomRowsOf(reservationId).map((r) => extraLineKey({ isCustom: true, title: r.description })),
          ].filter(Boolean));
          const after = sasLinesAfter(reservationId, {
            upsells, intents, sales, items,
          });
          const { beyond } = frozenRouting(reservationId, after);
          rewriteSasCustomItems(reservationId, items);
          SAS_UPSELL_NAMES.forEach((name) => applyUpsell(reservationId, upsells[name], intents[name].wanted, intents[name].offered));
          writeSoldOptions(reservationId, sales, upsellOptionIds);
          midStaySaleKeys = [...beyond].filter(([, over]) => over > 0).map(([key]) => key);
          // Merge into the mid-stay lines already stored (a prestation sold on the fiche earlier in
          // the stay keeps its own line verbatim) rather than recomputing the whole split.
          const detailRow = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
          const byKey = new Map();
          for (const line of storedMidStayLines(detailRow && detailRow.endOfStayComplementDetail)) {
            const key = line.key || extraLineKey(line);
            if (key && previousKeys.has(key) && !midStaySaleKeys.includes(key)) continue;
            byKey.set(key || line.label, line);
          }
          after.forEach((line, key) => {
            const over = beyond.get(key);
            if (!(over > 0)) { byKey.delete(key); return; }
            byKey.set(key, buildMidStayLine({ label: line.label, unitPrice: line.unitPrice, amount: over, key }));
          });
          model.syncMidStayComplement(reservationId, [...byKey.values()]);
        }

        // specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rule 2 — explicit « Complément encaissé »
        // confirmation on the arrival recap. Tri-state (same contract as the caution): undefined leaves the
        // marker untouched; true marks the arrival complement paid (first date kept via COALESCE); false
        // clears it. A normally-collected complement is thus NOT recalled at departure; a forgotten one
        // stays unpaid and IS recalled.
        // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 5 — the same answer also records
        // WHERE the complement will be collected: « En fin de séjour » (not settled) marks the
        // reservation deferred so every view presents a single end-of-stay complement; settling on
        // the spot clears the marker (fully reversible on a re-open).
        // specs/payments/single-payment-at-check-in.md §3.2 — what THIS commit actually settled, which is what
        // the group is allowed to claim. Filled by the two blocks below, read once at the end.
        const settledByThisCommit = [];
        if (complementSettled !== undefined) {
          if (complementSettled) {
            database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = COALESCE(complementPaidDate, ?), complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(today, complementPaidCash ? 1 : 0, reservationId);
            settledByThisCommit.push('complement');
            stampComplementPaidSplit(database, reservationId);
          } else {
            database.prepare("UPDATE reservations SET complementPaid = 0, complementPaidDate = NULL, complementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
          }
          // `complementPaidAtArrival` mirrors the two stay markers (specs/payments/single-payment-at-check-in.md
          // rule 9): the settlement is the SAS's own, so a re-open may undo it and a fiche edit takes
          // it away. Written apart and guarded — several minimal test schemas have no such column, and
          // the settlement above must not depend on it.
          try {
            database.prepare("UPDATE reservations SET complementPaidAtArrival = ? WHERE id = ?")
              .run(complementSettled ? 1 : 0, reservationId);
          } catch {
            // No marker column here: the complement is settled all the same.
          }
          // specs/sas/arrival-sas-rework.md rule 6 — « En attente » leaves the complement unpaid without moving it to the check-out.
          persistComplementDeferred(reservationId, !complementSettled && complementPending !== true);
        }

        // specs/sas/collect-stay-payment-at-check-in.md §3.3 rules 13-14 — the stay collected at the door.
        // Runs AFTER the complement lines: the contribution capture replays the engine on the stored
        // reservation, and the SAS lines are `inComplement = 1`, so they contribute NULL and leave the
        // acompte / solde conservation invariant alone. A capture that breaks it THROWS, which rolls
        // the whole check-in back rather than booking a half-attributed encaissement.
        if (stayPaid !== undefined) {
          const row = model.getRow(reservationId);
          const buckets = bucketStates(row);
          const targets = [
            {
              key: 'deposit',
              bucket: buckets.deposit,
              cols: ['depositPaid', 'depositPaidDate', 'depositPaidCash', 'depositPaidAtArrival'],
              prev: {
                paid: row.depositPaid, cash: row.depositPaidCash, date: row.depositPaidDate, atArrival: row.depositPaidAtArrival,
              },
            },
            {
              key: 'balance',
              bucket: buckets.balance,
              cols: ['balancePaid', 'balancePaidDate', 'balancePaidCash', 'balancePaidAtArrival'],
              prev: {
                paid: row.balancePaid, cash: row.balancePaidCash, date: row.balancePaidDate, atArrival: row.balancePaidAtArrival,
              },
            },
          ];
          // specs/payments/direct-installments.md rule 36 — a plan is settled by marking its remaining installments paid,
          // by the mode chosen at the door. « Pas maintenant » leaves them as they are.
          if (stayPaid && Number(row.installmentsUnpaidAmount || 0) > 0) {
            const recordInstallmentPayment = (...args) => paymentsPort.recordInstallmentPayment(...args);
            for (const installment of paymentsPort.listInstallmentsIn(database, reservationId).filter((i) => Number(i.paid) === 0)) {
              recordInstallmentPayment({ db: database, emit: require('../../settings/ports/pluginHost').emit }, { installmentId: installment.id, paidDate: today, method: stayPaidByCheque ? 'cheque' : (stayPaidCash ? 'cash' : 'card') });
            }
          }
          for (const target of targets.filter((t) => !keptBuckets.includes(t.key))) {
            const next = resolveStayPayment({
              bucket: target.bucket, prev: target.prev, stayPaid, stayPaidCash: Boolean(stayPaidCash), today,
            });
            if (!next) continue;
            const was = Number(target.prev.paid || 0) === 1;
            const willBe = next.paid === 1;
            // Re-read the row for the capture: the acompte is settled first in this very loop, and the
            // solde capture is defined as « what the line still owes AFTER its acompte snapshot ».
            // Handing it the pre-loop row makes it claim the whole line and break its own invariant.
            if (!was && willBe) model.captureStayContribs(reservationId, target.key);
            else if (was && !willBe) clearContribsOnUnflip({ db: database, reservationId, bucket: target.key });
            const [paidCol, dateCol, cashCol, markerCol] = target.cols;
            database.prepare(`UPDATE reservations SET ${paidCol} = ?, ${dateCol} = ?, ${cashCol} = ?, ${markerCol} = ?, updatedAt = datetime('now') WHERE id = ?`)
              .run(next.paid, next.date, next.cash, next.atArrival, reservationId);
            if (willBe) settledByThisCommit.push(target.key);
          }
        }

        // specs/payments/single-payment-at-check-in.md §3.2 rules 6-7 — the group. Nothing above changed:
        // every bucket keeps its own amount, its own date and its own accounting. What is added is
        // the sentence « these buckets were one collection », written from what the commit really
        // settled rather than from what the client claimed. Fewer than two buckets settled → no
        // group, and any previous one is dropped (the re-opened SAS that undoes a single payment
        // lands here with an empty list).
        if (groupArrivalPayment !== undefined) {
          const after = model.getRow(reservationId);
          const amountOf = { deposit: 'depositAmount', balance: 'balanceAmount', complement: 'complementAmount' };
          const total = settledByThisCommit.reduce((sum, b) => sum + (Number(after[amountOf[b]]) || 0), 0);
          const previous = parseGroup(after.arrivalPaymentGroup);
          const json = groupArrivalPayment
            ? serialiseGroup({
              // A check-in committed again keeps what its group could say of the means.
              means: previous ? previous.means : 'card',
              at: today,
              cash: Boolean(stayPaidCash || complementPaidCash),
              total,
              buckets: settledByThisCommit,
            })
            : null;
          try {
            database.prepare("UPDATE reservations SET arrivalPaymentGroup = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(json, reservationId);
            // rule 8bis — un SAS re-joué en « Plus tard » retire le paiement unique qu'un passage
            // précédent avait enregistré : ça aussi doit se relire.
            // specs/sas/arrival-payment-detail-and-adjustment.md rule 23 — …et la réduction (ou le
            // pourboire) meurt avec lui. Laissée derrière, elle continuerait à minorer `comptaCollected`
            // et le total du séjour au nom d'une collecte qui n'existe plus.
            if (previous && !json) {
              traceGroupDissolved(database, reservationId, previous, null);
              clearArrivalPaymentAdjustment(database, reservationId);
            }
          } catch {
            // Minimal test schemas without the column: the settlement above still stands.
          }
        }
        // specs/linen/sas-bath-linen-ghost-line.md §3 rules 1-2 — the arrival SAS never writes a billing line
        // into the end-of-stay complement: what the guest takes is the catalogue option activated on the
        // fiche just above. Any line left by the removed « réglé en fin de séjour » flow is dropped here,
        // unconditionally (NOT gated on the bath-linen step being shown — that gate is exactly why a
        // reservation carrying both the option and the ghost line could never repair itself).
        model.dropBathLinenGhostLine(reservationId);

        // specs/sas/arrival-departure-sas.md §3.6 — going all the way through the arrival SAS validates the
        // planning coche AND the dashboard « Prêt » + « Arrivé » (checkInReady is both). Forward-only
        // convenience: completing the SAS means the guest is in; re-committing re-affirms it, and it's
        // never auto-unticked here (the operator can always uncheck it on the planning/dashboard).
        database.prepare("UPDATE reservations SET checkInReady = 1, checkInDone = 1, updatedAt = datetime('now') WHERE id = ?").run(reservationId);

        // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 4 — the SAS runs after the
        // stay started, so its own lines would look like mid-stay sales at the next fiche save. They
        // belong to the ARRIVAL complement (they are already in `complementAmount`), so fold them
        // into the baseline at their current amount. Re-running the SAS re-folds the new amounts.
        // A sale made on a FROZEN complement is the exception: it was routed to the end-of-stay
        // complement just above, so folding its key here would erase it from the mid-stay split.
        const midStayKeySet = new Set(midStaySaleKeys);
        const sasKeys = [
          ...database.prepare('SELECT description FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1')
            .all(reservationId)
            .map((r) => extraLineKey({ isCustom: true, title: r.description })),
          ...sasOptionRowsOf(reservationId).map((r) => r.key),
        ].filter((key) => key && !midStayKeySet.has(key));
        model.addKeysToArrivalExtrasBaseline(reservationId, sasKeys);
        const appended = require('./extraSalesModel').stampSasLines(reservationId, new Date().toISOString(), { reopened });
        if (appended.length > 0) {
          model.addHistoryEntry(reservationId, 'update', [{ field: 'sasReopen', label: 'Sas d’arrivée rouvert', from: null, to: `Ajoutée à la réouverture : ${appended.join(', ')}` }]);
        }

        moveFinalPriceBy(reservationId, billedBefore);

        const paidLineRefusal = paidLines.finish({ forced: forceOverpayment === true, holdOwed: holdOwedLines === true, trimSpent: true });
        if (paidLineRefusal) throw Object.assign(new Error(paidLineRefusal.body.error), { refusal: paidLineRefusal });
        return database.prepare('SELECT complementAmount FROM reservations WHERE id = ?').get(reservationId).complementAmount;
      });
      const complementAmount = runNamingPaidOffers(tx, reservationId, offeredExtras);
      if (stayPaid || complementSettled) retireSettledLinksOf(database);
      return complementAmount;
    },
    // Single commit for the departure SAS: caution return + the dedicated end-of-stay complement. It
    // EXECUTES `planDepartureSas` (specs/sas/sas-departure-recap-server-side.md rule 2): the lines, their
    // pricing and the offered netting come from the plan, this method only writes. The extinguisher
    // charge is priced there too (specs/options/extinguisher-seal-and-repair-amounts.md §3.2) and the stored
    // amount is the authoritative sum of every line (no client-supplied total is trusted).
    commitDepartureSas(reservationId, {
      cautionReturned, endOfStayComplementDetail = null, extinguisherSealOkAtDeparture, extinguisherCharges,
      complementsSettled, complementsPaidCash, keptBuckets = [],
      // specs/sas/sas-offer-complement-lines.md §3.2 rule 6 — the arrival complement is collected at the
      // door when it was never settled, so its lines are offerable here too. Authoritative set, same
      // contract as the arrival `offeredExtras` (every in-complement line is addressable at check-out,
      // including the ones the arrival SAS wrote).
      offeredArrivalExtras,
      // specs/sas/offer-whole-complement.md §4.3 — the recalled gap lines offered by key, and the added people taken off the stay.
      offeredGapKeys, removeAddedGuests,
      forceOverpayment = false,
      holdOwedLines = false,
    } = {}) {
      const paidLines = paymentsPort.beginPaidLines(database, reservationId);
      const tx = database.transaction(() => {
        const today = localTodayIso();
        const plan = model.planDepartureSas(reservationId, {
          endOfStayComplementDetail, extinguisherSealOkAtDeparture, extinguisherCharges, offeredArrivalExtras, offeredGapKeys, removeAddedGuests,
        }, { withLines: false });
        // Rules 4-5 — only while the arrival complement is still owed (the plan hands nothing back otherwise); before the lines' own gestures.
        if (plan.recall) applyOfferedGaps(reservationId, { keys: offeredGapKeys, removeGuests: removeAddedGuests === true });
        // specs/sas/sas-offer-complement-lines.md §3.2 rule 6.ter — the check-out recap only RECALLS the
        // arrival complement when something is still owed on it; when it is not recalled, the recap
        // rendered no arrival line, so it holds no authority over their `offered` flags (the plan
        // hands back no refs then). Taken literally an empty set billed back every offered line — and an
        // arrival complement made entirely of gestes commerciaux sums to 0 €, which is exactly the case
        // where it is not recalled.
        const billedBeforeGifts = billedLinesOf(reservationId);
        applyOfferedComplementExtras(reservationId, plan.offeredRefs);
        moveFinalPriceBy(reservationId, billedBeforeGifts);
        // Mark the departure SAS done (refreshed on every re-commit; the planning button stays a
        // clickable ✓ so the SAS can be re-opened — specs/sas/reopen-completed-sas.md §3 rule 1 & 7).
        database.prepare("UPDATE reservations SET departureSasDoneAt = datetime('now'), updatedAt = datetime('now') WHERE id = ?").run(reservationId);
        // Caution returned — faithful, reversible edit (specs/sas/reopen-completed-sas.md §6). Same
        // undefined / set / clear contract as the arrival caution.
        if (cautionReturned !== undefined) {
          if (cautionReturned) {
            // Rule 75 — a return date that precedes the receipt (a stale one a fiche save left without the tick) is replaced by today.
            database.prepare(`UPDATE reservations SET cautionReturned = 1,
                cautionReturnedDate = CASE WHEN cautionReturnedDate IS NULL OR cautionReturnedDate = ''
                  OR (cautionReceivedDate IS NOT NULL AND cautionReceivedDate != '' AND cautionReturnedDate < cautionReceivedDate)
                  THEN ? ELSE cautionReturnedDate END,
                updatedAt = datetime('now') WHERE id = ?`)
              .run(today, reservationId);
          } else {
            database.prepare("UPDATE reservations SET cautionReturned = 0, cautionReturnedDate = NULL, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
          }
        }
        // specs/sas/adjustable-complement-amounts.md §3.3 rule 20 — through the single write point, so a
        // re-run of the departure SAS re-applies the operator's adjustment instead of erasing it.
        const amount = writeEndOfStayDetail(reservationId, plan.detail, model.getMidStaySettledNotes(reservationId), { asLines: true });

        // specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rules 4-5 — « Compléments encaissés »
        // confirmation on the departure recap. Tri-state (same contract as the caution). When ON, mark
        // paid WHATEVER has a positive amount, at the checkout moment:
        //   - the end-of-stay complement (when amount > 0);
        //   - the RECALLED arrival complement (when it's still unsettled: amount > 0 AND complementPaid = 0).
        // The two amounts stay SEPARATE in the DB (the tourist tax keeps its 46710000 routing). When OFF,
        // clear the end-of-stay marker (its own field). The arrival recall is mark-only here — an
        // over-collected arrival complement is reverted on the fiche (it can't be told apart from a
        // check-in collection without extra state).
        if (complementsSettled !== undefined) {
          const cash = complementsPaidCash ? 1 : 0;
          if (complementsSettled) {
            // « C'est nous qui l'avons encaissé » se mesure sur la TRANSITION, pas sur l'état final :
            // re-valider un départ sur un complément déjà réglé à la porte ne nous en rend pas
            // propriétaires, sinon le passage suivant se croirait autorisé à le dé-payer et on
            // retomberait sur le bug d'un cran plus loin (vu au test de bout en bout, 2026-08-31).
            // Rule 10 (audit R25-A1) — réglé ailleurs, il n'est pas re-tamponné non plus : sa caisse
            // interne reste celle de qui l'a encaissé.
            const was = database.prepare('SELECT endOfStayComplementPaid AS p FROM reservations WHERE id = ?').get(reservationId);
            const paidBefore = Number(was?.p || 0) === 1;
            if (amount > 0 && !keptBuckets.includes('endOfStayComplement') && (!paidBefore || settledByThisSas(database, reservationId))) {
              database.prepare("UPDATE reservations SET endOfStayComplementPaid = 1, endOfStayComplementPaidDate = COALESCE(endOfStayComplementPaidDate, ?), endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
                .run(today, cash, reservationId);
              if (!paidBefore) markEndOfStayPaidAtDeparture(database, reservationId, 1);
            }
            const arr = database.prepare('SELECT complementAmount, complementPaid FROM reservations WHERE id = ?').get(reservationId);
            if (arr && Number(arr.complementAmount || 0) > 0 && Number(arr.complementPaid || 0) === 0) {
              database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = COALESCE(complementPaidDate, ?), complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
                .run(today, cash, reservationId);
              stampComplementPaidSplit(database, reservationId);
            }
          } else if (!keptBuckets.includes('endOfStayComplement') && settledByThisSas(database, reservationId)) {
            // specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — « pas maintenant » ne
            // défait QUE ce que ce SAS a encaissé. Le complément de fin de séjour peut avoir été réglé
            // à la porte, dans le paiement unique de l'arrivée : le dé-payer ici effaçait de l'argent
            // réellement encaissé et laissait le groupe promettre une collecte dont une moitié était
            // redevenue due (constaté en production sur la réservation 22281, rejoué à l'identique en
            // dev le 2026-08-31).
            database.prepare("UPDATE reservations SET endOfStayComplementPaid = 0, endOfStayComplementPaidDate = NULL, endOfStayComplementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
              .run(reservationId);
            markEndOfStayPaidAtDeparture(database, reservationId, 0);
          }
        }
        // Extinguisher condition at departure (1 = bon état, 0 = pas bon état). The bill rides the detail.
        if (extinguisherSealOkAtDeparture !== undefined) {
          database.prepare("UPDATE reservations SET extinguisherSealOkAtDeparture = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(extinguisherSealOkAtDeparture ? 1 : 0, reservationId);
        }

        // specs/sas/arrival-departure-sas.md §3.6 — going all the way through the departure SAS validates the
        // planning coche = dashboard « Parti » (checkOutDone). Same forward-only, never-auto-untick rule
        // as the arrival flags above.
        database.prepare("UPDATE reservations SET checkOutDone = 1, updatedAt = datetime('now') WHERE id = ?").run(reservationId);
        const paidLineRefusal = paidLines.finish({ forced: forceOverpayment === true, holdOwed: holdOwedLines === true, trimSpent: true });
        if (paidLineRefusal) throw Object.assign(new Error(paidLineRefusal.body.error), { refusal: paidLineRefusal });
      });
      runNamingPaidOffers(tx, reservationId, offeredArrivalExtras);
    },
  };}

module.exports = { build };
