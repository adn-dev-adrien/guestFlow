// specs/plugins/meetch-cancellation-insurance.md rule 15 — the subscription body, field by field.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSubscriptionBody, buildItem, parisIso, DataRefusal } = require('../subscriptionPayload');

const reservation = {
  id: 7, reservationNumber: 'R-2027-007', startDate: '2027-07-01', endDate: '2027-07-04', checkInTime: '16:00', checkOutTime: '10:00', adults: 2, babies: 1, // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  createdAt: '2026-12-01 09:30:00', // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
};
const client = {
  firstName: 'Jeanne', lastName: 'Durand', email: 'jeanne@x.fr', phone: '0601020304',
  streetNumber: '12', street: 'rue des Lilas', postalCode: '18000', city: 'Bourges', emailLanguage: 'fr',
};
const input = { reservation, client, propertyName: 'Aventura Lodge', productId: 'prod_1', insuredAmount: 1000, premium: 50, now: new Date('2026-12-18T10:00:00Z') }; // date-literal-ok: injected clock.

test('every documented field is filled from the stay and the client', () => {
  const body = buildSubscriptionBody(input);
  assert.deepEqual(body, {
    product_id: 'prod_1',
    order_reference: 'R-2027-007',
    order_date: '2026-12-01T09:30:00+00:00', // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
    currency: 'EUR',
    preferred_locale: 'fr_FR',
    order_amount: 1000,
    insurance_amount: 50,
    buyer_firstname: 'Jeanne',
    buyer_lastname: 'Durand',
    buyer_email: 'jeanne@x.fr',
    buyer_phone: '0601020304',
    buyer_address: '12 rue des Lilas',
    buyer_zipcode: '18000',
    buyer_city: 'Bourges',
    items: [{
      number: 'R-2027-007', label: 'Aventura Lodge', event_name: 'Aventura Lodge', price: 1000, insurance_amount: 50,
      event_date_start: '2027-07-01T16:00:00+02:00', event_date_end: '2027-07-04T10:00:00+02:00', // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
      event_country: 'FR', holder_name: 'Jeanne Durand', holder_email: 'jeanne@x.fr', additional_data: { insured_count: 3 }, quantity: 1,
    }],
  });
});

test('an English-speaking client gets en_US; a stay without a number falls back to GF-<id>', () => {
  const body = buildSubscriptionBody({ ...input, client: { ...client, emailLanguage: 'en' }, reservation: { ...reservation, reservationNumber: null } });
  assert.equal(body.preferred_locale, 'en_US');
  assert.equal(body.order_reference, 'GF-7');
});

test('the premium is Meetch\'s, never anything else: insurance_amount equals the premium argument', () => {
  assert.equal(buildSubscriptionBody({ ...input, premium: 12.345 }).insurance_amount, 12.35);
});

test('winter dates carry +01:00', () => {
  assert.equal(parisIso('2027-01-10', '16:00'), '2027-01-10T16:00:00+01:00'); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  assert.equal(buildItem({ reservation: { ...reservation, startDate: '2027-01-10' }, client, propertyName: 'X', insuredAmount: 1, premium: 1 }).event_date_start, '2027-01-10T16:00:00+01:00'); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
});

test('data refusals: no e-mail, no name — without any call', () => {
  assert.throws(() => buildSubscriptionBody({ ...input, client: { ...client, email: '' } }), (e) => e instanceof DataRefusal && e.message === 'E-mail du client manquant.' && e.kind === 'data');
  assert.throws(() => buildSubscriptionBody({ ...input, client: { ...client, lastName: '' } }), DataRefusal);
});

test('optional buyer fields are left out when unknown', () => {
  const body = buildSubscriptionBody({ ...input, client: { firstName: 'A', lastName: 'B', email: 'a@b.fr' } });
  assert.equal('buyer_phone' in body, false);
  assert.equal('buyer_address' in body, false);
});
