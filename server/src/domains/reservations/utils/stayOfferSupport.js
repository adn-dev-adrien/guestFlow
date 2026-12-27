/**
 * What the guest-app offers that re-save a stay through the fiche's own save share (the cot, the travellers): the live reservation, the composed-stay guard and the sale options.
 */
const reservations = () => require('../models/reservationsModel');
const staySeams = () => require('./staySeams');

function storedStay(reservationId) {
  const stay = reservations().getByIdWithDetails(Number(reservationId));
  return stay && stay.kind === 'reservation' ? stay : null;
}

// A composed stay draws on the stock of several properties and its save re-derives its cots and counts from the composition lines (domain-privatization rules 30, 71): no offer there.
const isComposed = (stay) => Boolean(staySeams().stockPropertyIdsOf({ id: stay.id }));

// Only the line the offer moves: the stay is re-stated at today's engine, the change added on top, and the write carries the difference onto the stored figures (extraSale rule 30,
// reservation-save-keeps-pricing rule 3) — never a reprice of the whole stay at today's tariff.
const saleOptions = (base, now) => ({ sale: 'fiche', saleBase: base.row, now, keepAutoTypes: ['baby_bed'] });

module.exports = { storedStay, isComposed, saleOptions };
