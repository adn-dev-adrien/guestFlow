/**
 * specs/emails/stay-app-from-booking.md rules 1-2 — the stay link and the fallback open the pre-arrival from the booking,
 * whatever the distance to the arrival; the stay inside the window; the ended visitor mode after it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveLink, resolveLookup, deriveSession,
} = require('../currentStay');
const { TOKENS, FLAGS } = require('../emailContext');

const stay = (over = {}) => ({
  kind: 'reservation', propertyId: 1, startDate: '2099-07-06', endDate: '2099-07-09', checkInTime: '16:00', checkOutTime: '10:00', ...over,
});
const at = (iso) => new Date(iso);
const THREE_MONTHS_BEFORE = at('2099-04-01T12:00:00+02:00');

test('rule 1: the stay link opens the pre-arrival three months ahead', () => {
  assert.equal(resolveLink(stay(), THREE_MONTHS_BEFORE).mode, 'preArrival');
});

test('rule 1: inside the window the stay, after it the ended visitor mode', () => {
  assert.equal(resolveLink(stay(), at('2099-07-07T12:00:00+02:00')).mode, 'stay');
  const ended = resolveLink(stay(), at('2099-07-09T12:00:00+02:00'));
  assert.deepEqual([ended.mode, ended.ended], ['visitor', true]);
});

test('rule 2: the fallback accepts the stay from its booking, not after the window', () => {
  assert.equal(resolveLookup(stay(), THREE_MONTHS_BEFORE).mode, 'preArrival');
  assert.equal(resolveLookup(stay(), at('2099-07-09T12:00:00+02:00')), null);
});

test('rules 1-2: a cancelled, superseded or devis row opens nothing', () => {
  ['cancelled', 'superseded', 'devis'].forEach((kind) => {
    assert.equal(resolveLink(stay({ kind }), THREE_MONTHS_BEFORE), null, kind);
    assert.equal(resolveLookup(stay({ kind }), THREE_MONTHS_BEFORE), null, kind);
  });
});

test('rule 1: a link session opened three months ahead lives until the window opens', () => {
  const live = deriveSession({ propertyId: 1, origin: 'link', mode: 'preArrival' }, stay(), THREE_MONTHS_BEFORE);
  assert.equal(live.mode, 'preArrival');
  assert.equal(live.expiresAt.toISOString(), live.window.start.toISOString());
});

// specs/emails/stay-app-from-booking.md rule 8 — the guest app's link and flags are offered in the confirmation.
test('rule 8: stayAppUrl and hasStayApp are offered in the confirmation section', () => {
  assert.ok(TOKENS.find((t) => t.name === 'stayAppUrl').in.includes('confirmation'));
  assert.ok(FLAGS.find((f) => f.name === 'hasStayApp').in.includes('confirmation'));
});
