// specs/guest-app/guest-app.md rule 38bis — the home's « Commandes en cours » row shows only an order still waiting on something.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { isInProgress } = require('../orderProgress');

// date-literal-ok: compared with the injected NOW, never with today
const NOW = new Date('2026-12-05T10:00:00Z');
const prepared = { kind: 'option', id: 1, quantity: 1, needsStaff: true };
const selfService = { kind: 'option', id: 2, quantity: 1 };
// date-literal-ok: compared with the injected NOW, never with today
const bath = { kind: 'resource', id: 3, sessions: [{ date: '2026-12-05', start: '18:00', end: '19:00' }] };
const breakfast = (mornings) => ({ kind: 'breakfast', id: 4, mornings, time: '08:30', persons: 2 });

test('38bis — an order waiting for its payment is in progress, a bath alone included', () => {
  assert.equal(isInProgress({ status: 'awaiting_payment', lines: [bath] }, NOW), true);
});

test('38bis — a paid or confirmed article the team prepares is in progress until it is delivered', () => {
  assert.equal(isInProgress({ status: 'paid', lines: [prepared] }, NOW), true);
  assert.equal(isInProgress({ status: 'confirmed', lines: [prepared] }, NOW), true);
  assert.equal(isInProgress({ status: 'delivered', lines: [prepared] }, NOW), false);
});

test('38bis — a bath already booked is not in progress: its card on the home shows it', () => {
  assert.equal(isInProgress({ status: 'paid', lines: [bath] }, NOW), false);
  assert.equal(isInProgress({ status: 'confirmed', lines: [bath] }, NOW), false);
});

test('38bis — a bath beside an article still to deliver keeps the order in progress', () => {
  assert.equal(isInProgress({ status: 'paid', lines: [bath, prepared] }, NOW), true);
});

test('38bis — a self-service article is not waiting on a delivery', () => {
  assert.equal(isInProgress({ status: 'confirmed', lines: [selfService] }, NOW), false);
});

test('38bis — a breakfast is in progress while one of its mornings is today or later, on the Paris calendar', () => {
  // date-literal-ok: compared with the injected NOW, never with today
  assert.equal(isInProgress({ status: 'paid', lines: [breakfast(['2026-12-04', '2026-12-05'])] }, NOW), true);
  // date-literal-ok: compared with the injected NOW, never with today
  assert.equal(isInProgress({ status: 'paid', lines: [breakfast(['2026-12-03', '2026-12-04'])] }, NOW), false);
  // 23:30 UTC on the 4th is already the 5th in Paris.
  // date-literal-ok: compared with the injected NOW, never with today
  assert.equal(isInProgress({ status: 'paid', lines: [breakfast(['2026-12-04'])] }, new Date('2026-12-04T23:30:00Z')), false);
});

test('38bis — an expired, abandoned or refunded order is not in progress', () => {
  ['expired', 'abandoned', 'paid_conflict'].forEach((status) => assert.equal(isInProgress({ status, lines: [prepared] }, NOW), false));
});

test('38bis — an arrival hour awaiting its card is on the arrival card, not in the row; a bath moved alone stays', () => {
  const arrival = { kind: 'arrivalTime', time: '14:00' };
  assert.equal(isInProgress({ status: 'awaiting_payment', lines: [arrival] }, NOW), false);
  assert.equal(isInProgress({ status: 'awaiting_payment', lines: [{ ...arrival, bathOnly: true }] }, NOW), true);
});
