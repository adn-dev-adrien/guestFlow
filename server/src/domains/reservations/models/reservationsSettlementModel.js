/**
 * Settlement of the arrival / end-of-stay / complement buckets and the caution, and their release.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const paymentsPort = require('../ports/payments');
const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { cautionDefaultOf } = require('../../catalogue/utils/stayComposers');
const { paymentMarkEntries } = require('../utils/paymentMarkHistory');
const { stampComplementPaidSplit } = require('../utils/complementPaidSplit');
const { serialiseGroup, groupCovers, parseGroup, collectibleArrivalBuckets } = require('../../pricing/utils/arrivalPaymentGroup');
const { isCheckoutDone } = require('../utils/endOfStayCheckout');
const clearContribsOnUnflip = (...args) => paymentsPort.clearContribsOnUnflip(...args);
const { buildArrivalPaymentDetail } = require('../utils/arrivalPaymentDetail');
const { resolveArrivalPaymentAdjustment } = require('../utils/arrivalPaymentAdjustment');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { roundMoneyStrict } = require('../../../shared/money');
const { arrivalComplementDetailFromReservation, clearArrivalPaymentAdjustment, markEndOfStayPaidAtDeparture, retireSettledLinksOf, traceGroupDissolved } = require('./reservationsModelShared');

function build(ctx) {
  const { database, model, persistComplementDeferred } = ctx;

  return {
    /**
     * specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 15 — a stay bucket whose paid flag is
     * FLIPPED outside the arrival SAS stops being the SAS's: its ownership marker goes, and so does
     * its caisse-interne flag (a bucket the operator just un-ticked must not keep reading « settled »
     * through the cash flag, and a payment recorded on the fiche is never caisse interne).
     *
     * Called on a real change only: saving the fiche for an unrelated reason must not silently pull
     * a stay collected at the door back into the accounting.
     */
    releaseStayBucket(reservationId, bucket) {
      const marker = bucket === 'deposit' ? 'depositPaidAtArrival' : 'balancePaidAtArrival';
      const cash = bucket === 'deposit' ? 'depositPaidCash' : 'balancePaidCash';
      try {
        database.prepare(`UPDATE reservations SET ${marker} = 0, ${cash} = 0, updatedAt = datetime('now') WHERE id = ?`)
          .run(reservationId);
      } catch {
        // Minimal test schemas without the columns: nothing to release.
      }
      model.releaseArrivalPaymentGroup(reservationId, bucket);
    },
    /**
     * Record the single arrival payment FROM THE FICHE
     * (specs/payments/single-payment-from-the-fiche.md §3.2), without running a single SAS page.
     *
     * That restraint is the feature: re-opening the wizard to record one payment costs eleven pages,
     * several questions whose wrong answer REMOVES a sale, and — measured on 2026-08-31 — the
     * « préparé » flags of the planning cards. Here nothing but the payment columns is touched, so
     * the options, their `cardOccurrences` and the breakfast composition are safe by construction.
     *
     * `mode` is 'card' | 'cash' | 'undo'. The date is the operator's and is validated BEFORE this
     * runs (utils/arrivalPaymentDate) — the transaction never opens on a refused date.
     *
     * @returns {{buckets: string[], total: number, grouped: boolean}}
     */
    settleArrivalBuckets(reservationId, { mode, date } = {}) {
      const run = database.transaction(() => {
        const row = model.getRow(reservationId);
        if (!row) return { buckets: [], total: 0, grouped: false };

        if (mode === 'undo') {
          const group = parseGroup(row.arrivalPaymentGroup);
          if (!group) return { buckets: [], total: 0, grouped: false };
            for (const bucket of group.buckets) {
            if (bucket === 'endOfStayComplement') {
              database.prepare("UPDATE reservations SET endOfStayComplementPaid = 0, endOfStayComplementPaidDate = NULL, endOfStayComplementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
                .run(reservationId);
            } else if (bucket === 'complement') {
              database.prepare("UPDATE reservations SET complementPaid = 0, complementPaidDate = NULL, complementPaidCash = 0, updatedAt = datetime('now') WHERE id = ?")
                .run(reservationId);
              try {
                database.prepare('UPDATE reservations SET complementPaidAtArrival = 0 WHERE id = ?').run(reservationId);
              } catch { /* no marker column on a minimal schema */ }
            } else {
              const cols = bucket === 'deposit'
                ? ['depositPaid', 'depositPaidDate', 'depositPaidCash', 'depositPaidAtArrival']
                : ['balancePaid', 'balancePaidDate', 'balancePaidCash', 'balancePaidAtArrival'];
              const [paidCol, dateCol, cashCol, markerCol] = cols;
              database.prepare(`UPDATE reservations SET ${paidCol} = 0, ${dateCol} = NULL, ${cashCol} = 0, ${markerCol} = 0, updatedAt = datetime('now') WHERE id = ?`)
                .run(reservationId);
              clearContribsOnUnflip({ db: database, reservationId, bucket });
            }
          }
          database.prepare("UPDATE reservations SET arrivalPaymentGroup = NULL, updatedAt = datetime('now') WHERE id = ?")
            .run(reservationId);
          clearArrivalPaymentAdjustment(database, reservationId);
          return { buckets: group.buckets, total: group.total, grouped: false };
        }

        const cash = mode === 'cash' ? 1 : 0;
        const collectible = collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row) });
        if (collectible.length === 0) return { buckets: [], total: 0, grouped: false };

        for (const { bucket } of collectible) {
          if (bucket === 'endOfStayComplement') {
            // Scheduled for the door on departure, but this guest paid it on arrival: same columns,
            // same accounting, booked at the date the money actually changed hands.
            database.prepare("UPDATE reservations SET endOfStayComplementPaid = 1, endOfStayComplementPaidDate = ?, endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(date, cash, reservationId);
          } else if (bucket === 'complement') {
            database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
              .run(date, cash, reservationId);
            try {
              database.prepare('UPDATE reservations SET complementPaidAtArrival = 1 WHERE id = ?').run(reservationId);
            } catch { /* no marker column on a minimal schema */ }
            // Collecting the arrival complement CLOSES it: what is sold afterwards goes to the
            // end-of-stay complement instead of drifting between échéances (same rule as the fiche's
            // own « Marquer complément payé », specs/sas/mid-stay-extras-to-end-of-stay-complement.md).
            model.captureArrivalExtrasBaseline(reservationId);
            persistComplementDeferred(reservationId, false);
            stampComplementPaidSplit(database, reservationId);
          } else {
            // Best effort, exactly as at check-in: on a booking whose stored solde is the platform's
            // own figure the capture legitimately fails, and losing the payment over an attribution
            // the operator cannot fix would be worse than storing it with NULL contribs.
            model.captureStayContribs(reservationId, bucket);
            const cols = bucket === 'deposit'
              ? ['depositPaid', 'depositPaidDate', 'depositPaidCash', 'depositPaidAtArrival']
              : ['balancePaid', 'balancePaidDate', 'balancePaidCash', 'balancePaidAtArrival'];
            const [paidCol, dateCol, cashCol, markerCol] = cols;
            database.prepare(`UPDATE reservations SET ${paidCol} = 1, ${dateCol} = ?, ${cashCol} = ?, ${markerCol} = 1, updatedAt = datetime('now') WHERE id = ?`)
              .run(date, cash, reservationId);
          }
        }

        const buckets = collectible.map((b) => b.bucket);
        const total = roundMoneyStrict(collectible.reduce((sum, b) => sum + b.amount, 0));
        // A group of one is not a group: a lone bucket settled here is an ordinary payment, and the
        // fiche must not announce a « paiement unique » that groups nothing.
        const json = serialiseGroup({ at: date, cash, total, buckets, means: 'card' });
        try {
          database.prepare("UPDATE reservations SET arrivalPaymentGroup = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(json, reservationId);
        } catch { /* no column on a minimal schema: the settlement above still stands */ }
        return { buckets, total, grouped: Boolean(json) };
      });
      const settled = run();
      if (mode !== 'undo' && settled.buckets.length > 0) retireSettledLinksOf(database);
      return settled;
    },
    /**
     * specs/sas/arrival-sas-rework.md rule 38 — « Reçue » / « Pas de caution » from the home, the same writes as the SAS caution page: the live property
     * caution is frozen into the stay at receipt, a waiver only while no caution is held. → true when the marker moved.
     */
    settleCaution(reservationId, { received = false, waived = false } = {}) {
      const before = model.getRow(reservationId);
      const moved = model.settleCautionMark(reservationId, { received, waived });
      if (moved) model.traceSettledMarks(reservationId, before);
      return moved;
    },
    settleCautionMark(reservationId, { received = false, waived = false } = {}) {
      const today = localTodayIso();
      if (received) {
        // Composed-stay-guest-lifecycle rule 7 — a composed stay freezes the sum of its properties' cautions, not the lead's.
        return database.prepare("UPDATE reservations SET cautionReceived = 1, cautionReceivedDate = COALESCE(cautionReceivedDate, ?), cautionAmount = COALESCE(?, (SELECT defaultCautionAmount FROM read_properties WHERE id = reservations.propertyId)), cautionWaived = 0, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0")
          .run(today, cautionDefaultOf(database, reservationId), reservationId).changes > 0;
      }
      if (waived) {
        return database.prepare("UPDATE reservations SET cautionWaived = 1, updatedAt = datetime('now') WHERE id = ? AND COALESCE(cautionReceived, 0) = 0 AND COALESCE(cautionWaived, 0) = 0")
          .run(reservationId).changes > 0;
      }
      return false;
    },
    /**
     * specs/sas/arrival-sas-rework.md rules 32, 38 — the arrival complement alone collected (« CB / Chèque », « Liquide », or the guest's card link): the
     * complement bucket of `settleArrivalBuckets`, without the acompte, the solde or the end-of-stay complement that one settles with it.
     * → true when the complement was flipped now, false when there was nothing to collect.
     */
    // `door`: the arrival SAS collected it at the desk (a re-open may take it back). An online payment or the home's « En attente » action is no
    // SAS gesture: the marker is cleared, like a complement flipped from the fiche (review 2026-12-04, defer-arrival-complement-to-checkout rule 21).
    /**
     * specs/payments/cheque-planned-bank-date.md rule 31 — a cheque handed back on a cancelled stay: what it alone paid is unpaid again.
     */
    takeBackPayment(reservationId, { buckets = [], dropGroup = false, noteId = null }) {
      database.transaction(() => {
        for (const bucket of ['deposit', 'balance', 'complement', 'endOfStayComplement'].filter((b) => buckets.includes(b))) {
          database.prepare(`UPDATE reservations SET ${bucket}Paid = 0, ${bucket}PaidDate = NULL, ${bucket}PaidCash = 0, updatedAt = datetime('now') WHERE id = ?`)
            .run(reservationId);
          if (bucket === 'deposit' || bucket === 'balance') {
            database.prepare(`UPDATE reservations SET ${bucket}PaidAtArrival = 0 WHERE id = ?`).run(reservationId);
            clearContribsOnUnflip({ db: database, reservationId: Number(reservationId), bucket });
          }
        }
        if (dropGroup) database.prepare('UPDATE reservations SET arrivalPaymentGroup = NULL WHERE id = ?').run(reservationId);
        if (noteId != null) {
          const row = database.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(reservationId);
          const notes = JSON.parse(row.midStaySettledNotes || '[]').filter((note) => String(note.id) !== String(noteId));
          database.prepare('UPDATE reservations SET midStaySettledNotes = ? WHERE id = ?').run(JSON.stringify(notes), reservationId);
        }
      })();
    },
    settleArrivalComplement(reservationId, { mode, date, door = false } = {}) {
      const before = model.getRow(reservationId);
      const run = database.transaction(() => {
        const row = model.getRow(reservationId);
        if (!row || Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1) return false;
        if (!(round2(row.complementAmount) > 0)) return false;
        const cash = mode === 'cash' ? 1 : 0;
        database.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
          .run(date, cash, reservationId);
        try {
          database.prepare('UPDATE reservations SET complementPaidAtArrival = ? WHERE id = ?').run(door ? 1 : 0, reservationId);
        } catch { /* no marker column on a minimal schema */ }
        model.captureArrivalExtrasBaseline(reservationId);
        persistComplementDeferred(reservationId, false);
        stampComplementPaidSplit(database, reservationId);
        return true;
      });
      const flipped = run();
      if (flipped) {
        retireSettledLinksOf(database);
        model.traceSettledMarks(reservationId, before);
      }
      return flipped;
    },
    // specs/sas/arrival-sas-rework.md rule 38 — the home's and the note link's marks leave the fiche's history line (ledger rule 76).
    traceSettledMarks(reservationId, before) {
      const after = model.getRow(reservationId);
      const entries = paymentMarkEntries(before, after);
      if (before && after && Number(before.cautionWaived || 0) !== 1 && Number(after.cautionWaived || 0) === 1) {
        entries.push({ field: 'cautionWaived', label: 'Caution', from: 'À recevoir', to: 'Sans caution' });
      }
      if (entries.length > 0) model.addHistoryEntry(reservationId, 'update', entries);
    },
    /**
     * The complement's twin of `releaseStayBucket` (specs/payments/single-payment-at-check-in.md rules 8-9):
     * a complement flipped from the fiche is no longer the SAS's, so its ownership marker goes and
     * any single payment that named it is dissolved. Guarded — a minimal test schema has neither
     * column, and there is then nothing to release.
     */
    /**
     * specs/payments/single-payment-from-the-fiche.md rule 2bis — the end-of-stay complement is now groupable,
     * so flipping it from the fiche must dissolve the group like every other bucket does.
     */
    releaseEndOfStayBucket(reservationId) {
      model.releaseArrivalPaymentGroup(reservationId, 'endOfStayComplement');
    },
    /**
     * specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — la fiche vient de basculer le
     * complément de fin de séjour : ce n'est donc plus le SAS départ qui possède cet encaissement, et
     * il n'aura plus le droit de le défaire.
     */
    clearEndOfStayDepartureMarker(reservationId) {
      markEndOfStayPaidAtDeparture(database, reservationId, 0);
    },
    releaseComplementBucket(reservationId) {
      try {
        database.prepare("UPDATE reservations SET complementPaidAtArrival = 0, updatedAt = datetime('now') WHERE id = ?")
          .run(reservationId);
      } catch {
        // No marker column here: nothing to release.
      }
      model.releaseArrivalPaymentGroup(reservationId, 'complement');
    },
    /**
     * specs/payments/single-payment-at-check-in.md §3.2 rule 8 — a bucket that stops being settled takes the
     * whole group down with it. The group says « these buckets were ONE collection »; once one of
     * them is no longer collected, that sentence is false, and the fiche must stop showing a payment
     * that no longer exists. All-or-nothing by construction, so there is nothing to shrink.
     */
    releaseArrivalPaymentGroup(reservationId, bucket) {
      try {
        const row = database.prepare('SELECT arrivalPaymentGroup FROM reservations WHERE id = ?').get(reservationId);
        if (!row || !groupCovers(row.arrivalPaymentGroup, bucket)) return;
        const dissolved = parseGroup(row.arrivalPaymentGroup);
        database.prepare("UPDATE reservations SET arrivalPaymentGroup = NULL, updatedAt = datetime('now') WHERE id = ?")
          .run(reservationId);
        // rule 8bis — dire ce qui vient de disparaître, et à cause de quelle échéance.
        traceGroupDissolved(database, reservationId, dissolved, bucket);
        // specs/sas/arrival-payment-detail-and-adjustment.md rule 23 — the réduction dies with the payment
        // it was granted on. Left behind, it would keep lowering `comptaCollected` and the total du
        // séjour of a collection that no longer exists.
        clearArrivalPaymentAdjustment(database, reservationId);
      } catch {
        // Minimal test schemas without the column: no group to release.
      }
    },
    /**
     * specs/sas/arrival-payment-detail-and-adjustment.md §3.2 — what the guest actually handed over.
     *
     * `target` is the operator's amount; the réduction and the pourboire are DERIVED from it against
     * the buckets the group settled, and the réduction is clamped to the accommodation before being
     * stored (rule 16). Storing the derived pair rather than the target is what lets every reader —
     * the fiche, `comptaCollected`, the journal — apply it without re-deriving anything.
     *
     * `null` clears the adjustment. Returns the resolution, or `null` when there is no group to
     * adjust (a payment must exist before it can have been made for less).
     */
    setArrivalPaymentAdjustment(reservationId, { target } = {}) {
      const run = database.transaction(() => {
        const reservation = model.getByIdWithDetails(reservationId);
        if (!reservation) return null;
        const group = parseGroup(reservation.arrivalPaymentGroup);
        if (!group) return null;
        const detail = buildArrivalPaymentDetail(reservation, {
          buckets: group.buckets,
          complementDetail: group.buckets.includes('complement')
            ? arrivalComplementDetailFromReservation(reservation, { includeOffered: true })
            : null,
        });
        const resolved = resolveArrivalPaymentAdjustment({
          bucketsTotal: detail.bucketsTotal,
          accommodation: detail.accommodation,
          target,
        });
        database.prepare(`UPDATE reservations SET arrivalPaymentReduction = ?, arrivalPaymentTip = ?,
                          updatedAt = datetime('now') WHERE id = ?`)
          .run(resolved.reduction || null, resolved.tip || null, reservationId);
        // The group records what the guest handed over, so its total follows the adjustment. A total
        // of 0 € (everything given away) is the one case left alone: `buildGroup` refuses a group
        // worth nothing, and rewriting it would DELETE the payment instead of adjusting it. The fiche
        // computes its total live from the lines, so nothing is lost by keeping the stored one.
        if (resolved.total > 0) {
          database.prepare("UPDATE reservations SET arrivalPaymentGroup = ?, updatedAt = datetime('now') WHERE id = ?")
            .run(serialiseGroup({ ...group, total: resolved.total }), reservationId);
        }
        return resolved;
      });
      return run();
    },
  };}

module.exports = { build };
