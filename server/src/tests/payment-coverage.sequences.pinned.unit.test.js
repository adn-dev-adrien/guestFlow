// specs/payments/fiche-payment-coverage.md rule 15b and specs/pricing/pricing-components.md rule 37 (loop 2 r4, reservations-calendar-sas-e1 and -e2) — the seeds that exposed the two findings, replayed alone
// through the sequence harness: a complement paid in two methods then moved to the departure (e1), a party corrected after the solde that lowers the percentage tax (e2). They fail on the code
// before the fix whatever block of seeds the other two files draw; the generator is paymentCoverageSequencesHarness.js (no suite imports another suite).
const test = require('node:test');
const { runSequences } = require('./paymentCoverageSequencesHarness');

// Each seed was found by running the harness with the fix reverted, at the base named beside it.
const PINNED = [
  31337053, // COVERAGE_BASE=31337000: complement > balance > toDeparture — a line the collected complement paid is moved to the departure (e1)
  9100187, // COVERAGE_BASE=9100087: party > complement — the accommodation reads « partiel » with nothing left to pay (e2)
  5000109, // COVERAGE_BASE=5000000: party > complement, the same shape on another property (e2)
];

test(`rules 12-13, 15b — the ${PINNED.length} pinned seeds of the e1 and e2 findings keep the coverage display sound after every step`, () => runSequences('a', { seeds: PINNED }));
