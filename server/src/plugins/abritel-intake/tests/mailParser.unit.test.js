// specs/platforms/abritel-mail-intake.md rules 2-5 — the parser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAbritelMail, isBookingMail } = require('../mailParser');
const { bookingMail, BOOKING_MAIL, EXTRAS_MAIL } = require('./fixtures');

const booking = (text) => {
  const parsed = parseAbritelMail(text);
  assert.ok(parsed.ok, parsed.error);
  return parsed.booking;
};

test('the 2026-12 mail', () => {
  assert.deepEqual(booking(BOOKING_MAIL), {
    // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
    code: 'HA-ABC123', listingNumber: '2577203', startDate: '2027-01-03', endDate: '2027-01-05', adults: 10, children: 0,
    firstName: 'Lucas', lastName: 'MARTIN', phone: '+33600000001', message: '', items: [{ label: '2 nuits', amount: 656 }],
    total: 656, cleaningFee: 0, touristTax: 24, commission: 78.72, transactionFee: 0, payout: 577.28,
  });
});

test('a discounted booking with cleaning and extra guests', () => {
  const b = booking(EXTRAS_MAIL);
  assert.deepEqual(b.items.map((i) => i.amount), [1080, -108, 40, 210]);
  assert.deepEqual([b.total, b.cleaningFee, b.commission, b.payout], [1222, 40, 73.32, 1148.68]);
});

test('labels and values on one line are read the same', () => {
  const b = booking(BOOKING_MAIL.replace(/\n {2}/g, ': '));
  assert.deepEqual([b.code, b.listingNumber, b.total, b.payout], ['HA-ABC123', '2577203', 656, 577.28]);
});

test('a guest message cannot override any field', () => {
  const message = ['Bonjour !', '-------', 'Numéro de réservation', 'HA-EVIL99', 'Paiement du voyageur', '9 nuits 1,00 €',
    'Montant de la réservation', '1,00 €', 'Paiement estimé 1,00 €', 'Nom du vacancier', 'FAUX Nom'].join('\n');
  const b = booking(bookingMail({ message }));
  assert.deepEqual([b.code, b.total, b.payout, b.lastName], ['HA-ABC123', 656, 577.28, 'MARTIN']);
  assert.equal(b.message, message);
});

test('dates: across New Year, one night, a wrong night count', () => {
  const across = booking(bookingMail({ dates: '31 déc. 2026 - 3 janv. 2027, 3 nuits' }));
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  assert.deepEqual([across.startDate, across.endDate], ['2026-12-31', '2027-01-03']);
  const yearOnEnd = booking(bookingMail({ dates: '31 déc. - 3 janv. 2027, 3 nuits' }));
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  assert.equal(yearOnEnd.startDate, '2026-12-31');
  const one = booking(bookingMail({ dates: '24 déc. - 25 déc. 2027, 1 nuit' }));
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  assert.equal(one.endDate, '2027-12-25');
  for (const dates of ['3 janv. - 5 janv. 2027, 4 nuits', '30 févr. - 2 mars 2027, 2 nuits', '5 janv. - 3 janv. 2027, 2 nuits']) {
    assert.equal(parseAbritelMail(bookingMail({ dates })).ok, false, dates);
  }
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  assert.equal(booking(bookingMail({ dates: '30 juin - 2 juil. 2027, 2 nuits' })).endDate, '2027-07-02');
});

test('names and phones', () => {
  const who = (name) => { const b = booking(bookingMail({ name })); return [b.firstName, b.lastName]; };
  assert.deepEqual(who('DURAND Hugo'), ['Hugo', 'DURAND']);
  assert.deepEqual(who('Jeanne MOREAU'), ['Jeanne', 'MOREAU']);
  assert.deepEqual(who('camille petit'), ['camille', 'petit']);
  assert.equal(booking(bookingMail({ phone: '+33 06 00 00 00 01' })).phone, '+33600000001');
  assert.equal(booking(bookingMail({ phone: '+32470000000' })).phone, '+32470000000');
  for (const phone of ['non communiqué', '612345678', '+1234567']) assert.equal(booking(bookingMail({ phone })).phone, '', phone);
});

test('the message: kept whole up to 4 000 characters, with or without its closing dashes', () => {
  const long = 'Nous arrivons tard. '.repeat(30).trim();
  assert.equal(booking(bookingMail({ message: long })).message, long);
  assert.equal(booking(bookingMail({ message: 'x'.repeat(5000) })).message.length, 4000);
  assert.equal(booking(bookingMail({ message: 'Bonjour' }).replaceAll('-------', '')).message, 'Bonjour');
});

test('an unreadable tax and a party without an adult are refused, never read as 0', () => {
  assert.equal(parseAbritelMail(bookingMail({ tax: '1024,00' })).ok, false);
  assert.equal(parseAbritelMail(bookingMail({ party: '0 adulte, 2 enfants' })).ok, false);
  assert.equal(booking(BOOKING_MAIL.replace(/Taxes de séjour que nous reversons\n.*\n/, '')).touristTax, 0);
});

test('a reply and a cancellation are not booking mails', () => {
  assert.equal(isBookingMail(BOOKING_MAIL), true);
  assert.equal(isBookingMail('MARTIN Lucas a répondu à votre message\nNuméro de réservation HA-ABC123'), false);
  assert.equal(isBookingMail(`Votre réservation est confirmée a répondu à votre message\n${BOOKING_MAIL}`), false, 'a guest named like the subject line');
  assert.equal(isBookingMail('MARTIN Lucas a annulé sa réservation\nNuméro de réservation HA-ABC123'), false);
});
