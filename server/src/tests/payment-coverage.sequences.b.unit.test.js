// specs/payments/fiche-payment-coverage.md rules 12-13 — the payment-coverage display, proved generatively, second quarter of the seeded runs; the generator is paymentCoverageSequencesHarness.js (no suite imports another suite).
const test = require('node:test');
const { runSequences, share } = require('./paymentCoverageSequencesHarness');

const { from, to } = share('b');

test(`rules 12-13 — ${to - from} seeded random payment sequences (second quarter) keep the coverage display sound after every step`, { skip: to <= from && 'a pinned COVERAGE_SEED replays in the first file' }, () => runSequences('b'));
