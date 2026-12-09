/**
 * The three buckets of a visit's money, by the moment each line was sold — the stay's complement buckets for a sale document
 * (specs/resources/outside-booking-fiche-page.md rules 36-38, 41; specs/sas/complement-buckets-by-moment.md, specs/sas/adjustable-complement-amounts.md,
 * specs/sas/defer-arrival-complement-to-checkout.md):
 *
 *   `seance`   « Séance »                          the booking: the session and what was chosen when booking — the stay's solde
 *   `arrival`  « Complément d'arrivée »            what the arrival SAS added
 *   `end`      « Complément de fin de séance »     what was sold after the arrival (the fiche once `arrivedAt` is set, the departure SAS)
 *
 * The bucket of a line is decided by the server when it sells the line and stored on it, in the sale line's `source` (`visit`, `visit-arrival`, `visit-end`): a
 * clock comparison between `soldAt` and `arrivedAt` would depend on the two formats (ISO vs SQLite `datetime('now')`) and on a second's resolution. Any other source —
 * the site, a payment link, a session paid before the document — is a line of the booking: « Séance ». With the arrival complement deferred to the end of the session, the
 * arrival lines are filed under `end` (one merged « Complément de fin de séance »): the amounts go through the stay's own `splitComplementBuckets`.
 *
 *   BUCKETS, SOURCES, OVERRIDE_COLUMNS
 *   bucketOfSource(source)                                  → 'seance' | 'arrival' | 'end'
 *   bucketsOf(lines, { deferred, overrides, sessionRef, sessionAutoCents }) → the non-empty buckets, in order:
 *       `{ key, label, group, lines: [{ lineId, ref, label, quantity, totalCents, offered, status, settledCents }], totalCents, paidCents, remainingCents, adjusted, overrideCents, autoCents }`
 *   filed(lines, deferred)                                  the live lines by bucket `{ seance, arrival, end }`
 *   absorberOf(key, members, sessionRef)                    the line that takes the gap of a frozen bucket: the session for « Séance », else the last priced line (a line being quoted, flagged `draft`, counts)
 */
const sdk = require('../sdk');

const splitComplementBuckets = (args) => sdk.coreModule('complementBuckets').splitComplementBuckets(args);

const BUCKETS = Object.freeze({
  seance: Object.freeze({ key: 'seance', label: 'Séance', group: 'Séance' }),
  arrival: Object.freeze({ key: 'arrival', label: 'Complément d’arrivée', group: 'À l’arrivée' }),
  end: Object.freeze({ key: 'end', label: 'Complément de fin de séance', group: 'En fin de séance' }),
});
const ORDER = Object.freeze(['seance', 'arrival', 'end']);
const SOURCES = Object.freeze({ seance: 'visit', arrival: 'visit-arrival', end: 'visit-end' });
const OVERRIDE_COLUMNS = Object.freeze({ seance: 'ledgerSeanceCents', arrival: 'ledgerArrivalCents', end: 'ledgerEndCents' });

const bucketOfSource = (source) => (source === SOURCES.arrival ? 'arrival' : source === SOURCES.end ? 'end' : 'seance');

// A line of the document that counts: stored or drafted, not cancelled.
const isLive = (line) => line.status !== 'cancelled';

/** The key of the bucket a line is filed under, the deferral applied. */
const keyOf = (line, deferred) => {
  const key = line.bucket || bucketOfSource(line.source);
  return deferred && key === 'arrival' ? 'end' : key;
};

/** The line a frozen bucket absorbs its gap in: the session for « Séance » (when it is priced), else the last priced line sold into the bucket. Null when none can. */
function absorberOf(key, members, sessionRef) {
  const priced = members.filter((line) => (line.id != null || line.draft === true) && !line.offered && line.source !== 'paidElsewhere');
  if (key === 'seance') return priced.find((line) => line.fulfilmentRef === sessionRef) || null;
  return priced.length ? priced[priced.length - 1] : null;
}

const sum = (list, field) => list.reduce((total, line) => total + (Number(line[field]) || 0), 0);

/** The live lines of the document filed by bucket, the deferral applied: `{ seance, arrival, end }`, each a list (empty when the bucket has nothing). */
function filed(lines, deferred = false) {
  const live = lines.filter(isLive);
  const raw = Object.fromEntries(ORDER.map((key) => [key, live.filter((line) => keyOf(line, false) === key)]));
  return {
    seance: raw.seance,
    arrival: deferred ? [] : raw.arrival,
    end: deferred ? [...raw.arrival, ...raw.end] : raw.end,
  };
}

function bucketsOf(lines, {
  deferred = false, overrides = {}, sessionRef = null, sessionAutoCents = null,
} = {}) {
  const byKey = filed(lines, deferred);
  // The stay's own filing of the amounts: a deferred arrival complement is one with the end.
  const split = splitComplementBuckets({
    complementAmount: sum(byKey.arrival, 'totalCents') / 100, complementPaid: 0, midStaySettledTotal: 0, endOfStayComplementTotal: sum(byKey.end, 'totalCents') / 100, filedAtEndOfStay: deferred === true,
  });
  return ORDER.filter((key) => byKey[key].length).map((key) => {
    const members = byKey[key];
    const totalCents = key === 'seance' ? sum(members, 'totalCents') : Math.round((key === 'arrival' ? split.arrival : split.endOfStay) * 100);
    const paidCents = sum(members, 'settledCents');
    const overrideCents = Number.isInteger(overrides[key]) ? overrides[key] : null;
    const absorber = absorberOf(key, members, sessionRef);
    // What the engine would ask without the freeze: the absorber at its own price (the session's adjusted price for « Séance », its catalogue figure otherwise).
    const absorberAuto = absorber ? (key === 'seance' && Number.isInteger(sessionAutoCents) ? sessionAutoCents : Number(absorber.catalogueCents ?? absorber.totalCents)) : 0;
    return {
      key,
      label: BUCKETS[key].label,
      group: BUCKETS[key].group,
      lines: members.map((line) => ({
        lineId: line.id == null ? null : line.id, ref: line.ref, label: line.label, quantity: line.quantity, totalCents: line.totalCents, offered: Boolean(line.offered), status: line.status, settledCents: Number(line.settledCents) || 0,
      })),
      totalCents,
      paidCents,
      remainingCents: Math.max(0, totalCents - paidCents),
      adjusted: overrideCents !== null,
      overrideCents,
      autoCents: overrideCents === null || !absorber ? totalCents : totalCents - absorber.totalCents + absorberAuto,
    };
  });
}

module.exports = {
  BUCKETS, SOURCES, OVERRIDE_COLUMNS, ORDER, bucketOfSource, bucketsOf, filed, absorberOf, keyOf,
};
