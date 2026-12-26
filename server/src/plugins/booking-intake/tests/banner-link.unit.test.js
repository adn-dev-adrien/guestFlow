// specs/platforms/booking-extranet-intake.md rule 40 — the fiche's banner carries the reservation's page on the Booking extranet, built by the server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createIntakeService } = require('../intakeService');

const serviceOf = (intake) => createIntakeService({ intakes: { latestForReservation: () => intake } });
// date-literal-ok: a stored creation stamp, nothing is compared with today
const base = { id: 4, status: 'applied', createdAt: '2026-10-15 13:52:00', parsed: {}, guestMessagePending: false };

test('rule 40: the block names the extranet page of the reservation', () => {
  const block = serviceOf({ ...base, hotelId: '1234', resId: '5678' }).blockFor(1);
  assert.match(block.bookingUrl, /^https:\/\/admin\.booking\.com\/.*hotel_id=1234&res_id=5678$/);
});

test('rule 40: no establishment or no booking number, no link', () => {
  assert.equal(serviceOf({ ...base, hotelId: '', resId: '5678' }).blockFor(1).bookingUrl, null);
  assert.equal(serviceOf({ ...base, hotelId: '1234', resId: '' }).blockFor(1).bookingUrl, null);
});
