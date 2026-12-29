/**
 * Pure: a stay + its client → the body Meetch's `POST /subscriptions` expects
 * (specs/plugins/meetch-cancellation-insurance.md rule 15; OpenAPI schemas Subscription and Item).
 *
 * `insurance_amount` is what the buyer paid, Meetch's premium: the guest is charged nothing on top (rule 32).
 */

const { round2 } = require('./pricing');

class DataRefusal extends Error {
  constructor(message) {
    super(message);
    this.kind = 'data';
  }
}

const text = (v) => String(v == null ? '' : v).trim();
const cap = (v, n) => text(v).slice(0, n);

// shortcut: events are dated in Europe/Paris, the only timezone of the operator; revisit for a foreign property.
function parisIso(date, time) {
  const probe = new Date(`${date}T${time}:00Z`);
  const part = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' })
    .formatToParts(probe).find((p) => p.type === 'timeZoneName');
  const offset = part ? part.value.replace('GMT', '') : '';
  return `${date}T${time}:00${offset || '+00:00'}`;
}

// sqlite `datetime('now')` is UTC without offset.
function orderDateOf(createdAt, now) {
  const raw = text(createdAt);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) return `${raw.replace(' ', 'T')}+00:00`;
  return raw || now.toISOString();
}

function holderOf(client) {
  return [text(client.firstName), text(client.lastName)].filter(Boolean).join(' ');
}

/** The single insured item, also what a date change `PUT`s back in full (rule 18). */
function buildItem({ reservation, client, propertyName, insuredAmount, premium }) {
  return {
    number: cap(reservation.reservationNumber || `GF-${reservation.id}`, 128),
    label: cap(propertyName || 'Séjour', 100),
    event_name: cap(propertyName || 'Séjour', 100),
    price: round2(insuredAmount),
    insurance_amount: round2(premium),
    event_date_start: parisIso(reservation.startDate, reservation.checkInTime || '16:00'),
    event_date_end: parisIso(reservation.endDate, reservation.checkOutTime || '10:00'),
    event_country: 'FR',
    holder_name: cap(holderOf(client), 100),
    ...(text(client.email) ? { holder_email: cap(client.email, 100) } : {}),
    // Rule 35 — the travellers are declared as a number; `quantity` multiplies the price and stays 1.
    additional_data: { insured_count: ['adults', 'children', 'teens', 'babies'].reduce((n, k) => n + (Number(reservation[k]) || 0), 0) },
    quantity: 1,
  };
}

function buildSubscriptionBody({ reservation, client, propertyName, productId, insuredAmount, premium, now = new Date() }) {
  const email = text(client.email);
  if (!email) throw new DataRefusal('E-mail du client manquant.');
  if (!text(client.firstName) || !text(client.lastName)) throw new DataRefusal('Nom du client manquant.');
  const street = [text(client.streetNumber), text(client.street)].filter(Boolean).join(' ') || text(client.address);
  const optional = {
    buyer_phone: cap(client.phone, 20),
    buyer_address: cap(street, 100),
    buyer_zipcode: cap(client.postalCode, 10),
    buyer_city: cap(client.city, 50),
  };
  return {
    product_id: productId,
    order_reference: cap(reservation.reservationNumber || `GF-${reservation.id}`, 128),
    order_date: orderDateOf(reservation.createdAt, now),
    currency: 'EUR',
    preferred_locale: String(client.emailLanguage || 'fr').toLowerCase().startsWith('en') ? 'en_US' : 'fr_FR',
    order_amount: round2(insuredAmount),
    insurance_amount: round2(premium),
    buyer_firstname: cap(client.firstName, 50),
    buyer_lastname: cap(client.lastName, 50),
    buyer_email: cap(email, 100),
    ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v)),
    items: [buildItem({ reservation, client, propertyName, insuredAmount, premium })],
  };
}

module.exports = { buildSubscriptionBody, buildItem, parisIso, DataRefusal };
