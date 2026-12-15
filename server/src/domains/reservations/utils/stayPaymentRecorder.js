/**
 * The one way a stay payment is recorded (specs/plugins/plugins-phase-3a-online-payment.md rules 1, 3).
 *
 * A payment ticked by hand on the fiche and a payment received through a provider's link used to be
 * two different writes: the online one flipped the flag with a raw UPDATE and skipped the contribs
 * capture the accounting reads. Both now go through `recordStayPayment`, so the same acompte leaves the
 * same rows whichever way it arrived.
 *
 * `bucket` ∈ deposit | balance | full (full = the deposit, then the balance). A bucket already paid is
 * left untouched, so a replayed webhook records nothing twice. Everything happens in one transaction:
 * a capture that breaks the conservation invariant throws and nothing is ticked — except for money
 * already received (`keepPaymentOnCaptureFailure`, the online path): the flag is ticked anyway, as it
 * always was, the capture is skipped and the failure is reported, because a payment the guest made must
 * never vanish from the stay.
 */

const captureContribsOnFlip = (...args) => paymentsPort.captureContribsOnFlip(...args);

const captureBucketSplit = (...args) => paymentsPort.captureBucketSplit(...args);
const syncAllocations = (...args) => paymentsPort.syncStayAllocations(...args);
const paymentsPort = require('../ports/payments');
const stayFacade = require('../ports/stayFacade');
const stayPaymentRecorderModel = require('../models/stayPaymentRecorderModel');

const BUCKETS = { deposit: ['deposit'], balance: ['balance'], full: ['deposit', 'balance'] };
const COLUMNS = {
  deposit: { flag: 'depositPaid', date: 'depositPaidDate' },
  balance: { flag: 'balancePaid', date: 'balancePaidDate' },
};

// The day on the server's clock (Europe/Paris in production), not the UTC one: a payment at 00:30 is
// that day's.
const localDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const todayIso = () => localDay(new Date());

// A provider's timestamp as the day it is in Paris; null when it cannot be read.
function paidDayOf(paidAt) {
  if (!paidAt) return null;
  const d = new Date(paidAt);
  return Number.isNaN(d.getTime()) ? null : localDay(d);
}

const BUCKET_LABELS = { deposit: 'acompte', balance: 'solde' };

/**
 * @param {object} deps
 * @param {object} deps.db                better-sqlite3 handle
 * @param {object} deps.reservationsModel getRow(id), releaseStayBucket(id, bucket) (and, for the ledger link bookings, releaseComplementBucket, captureArrivalExtrasBaseline, addHistoryEntry)
 * @param {Function} [deps.emit]          plugin event bus emit (reservation.paid)
 * @param {{ reservationId: number, bucket: string, paidDate?: string, keepPaymentOnCaptureFailure?: boolean }} payment
 * @returns {{ flipped: string[], captureFailed: string[] }} the buckets this call ticked, and those
 *   ticked without their capture
 */
function recordStayPayment({ db, reservationsModel, emit }, { reservationId, bucket, paidDate, keepPaymentOnCaptureFailure = false, origin = 'online' }) {
  const buckets = BUCKETS[bucket];
  if (!buckets) throw new Error(`Unknown payment bucket: ${bucket}`);
  const id = Number(reservationId);
  const date = paidDate || todayIso();
  const flipped = [];
  const captureFailed = [];

  db.transaction(() => {
    buckets.forEach((b) => {
      const row = reservationsModel.getRow(id);
      if (!row) throw new Error(`Reservation ${id} not found`);
      if (Number(row[COLUMNS[b].flag] || 0) === 1) return;
      // A paid full link pays the solde alone when there is no acompte: a 0 € acompte is never ticked as collected (loop r1 prod-data-3).
      if (bucket === 'full' && b === 'deposit' && !(Number(row.depositAmount || 0) > 0)) return;
      if (!keepPaymentOnCaptureFailure) {
        // A tick by hand without the shared fallback: a failed capture refuses the tick (savepoint).
        db.transaction(() => captureContribsOnFlip({ db, reservation: row, bucket: b }))();
      } else {
        // Money already received (rule 37 / 42): the shared capture never throws — engine split, else
        // the stored-amount split, else none (logged). Said on the stay when the engine split failed.
        const outcome = captureBucketSplit({ db, reservation: row, bucket: b });
        if (outcome !== 'captured') {
          captureFailed.push(b);
          const label = origin === 'fiche' ? `Encaissement (${BUCKET_LABELS[b]})` : `Paiement en ligne (${BUCKET_LABELS[b]})`;
          const to = outcome === 'stored' || outcome === 'legacy'
            ? 'reçu, répartition comptable sur les montants enregistrés' : 'reçu, répartition comptable non enregistrée';
          stayPaymentRecorderModel.insertReservationHistory(db, id, JSON.stringify([{ field: b, label, from: null, to }]));
        }
      }
      stayPaymentRecorderModel.updateReservationsFlag(db, COLUMNS[b].flag, COLUMNS[b].date, date, id);
      reservationsModel.releaseStayBucket(id, b);
      flipped.push(b);
    });
    // Rule 74 — the allocations of the money just received, in the same transaction.
    syncAllocations(db, id);
  }).immediate();

  if (flipped.length) {
    // specs/payments/payment-link-lifecycle.md rules 32, 37 — money makes the stay hold its nights: the first paid wins,
    // and the unpaid requests on them lose their links.
    require('./datesTaken').withdrawForStay(db, id);
    if (emit) emit('reservation.paid', { reservationId: id, bucket });
  }
  return { flipped, captureFailed };
}

// The wiring the core uses, on the app's database or on a given one (the poll and webhook effects take
// theirs injected). Neat listens to `reservation.paid` (specs/plugins/plugins-phase-3b-neat.md rule 9).
function depsFor(database) {
  const appDb = require('../../../database');
  const db = database || appDb;
  return {
    db,
    reservationsModel: {
      getRow: (id) => stayFacade.getRowIn(db, id),
      releaseStayBucket: (id, bucket) => stayFacade.releaseStayBucketIn(db, id, bucket),
      releaseComplementBucket: (id) => stayFacade.releaseComplementBucketIn(db, id),
      captureArrivalExtrasBaseline: (id) => stayFacade.captureArrivalExtrasBaselineIn(db, id),
      addHistoryEntry: (...args) => stayFacade.addHistoryEntryIn(db, ...args),
    },
    emit: require('../../settings/ports/pluginHost').emit,
  };
}

const defaultDeps = () => depsFor(null);

module.exports = { paidDayOf, recordStayPayment, defaultDeps, depsFor, BUCKETS };
