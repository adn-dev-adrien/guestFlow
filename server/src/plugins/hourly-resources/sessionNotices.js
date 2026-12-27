/**
 * What the operator is told of a session sold outside a stay (specs/site/site-outside-resource-booking.md rule 23): a push on the shared channel `online-sales` and an e-mail, both built from the
 * booking and the resource, never from a literal activity. Pure: no database, no clock.
 *
 *   bookedNotice({ resourceName, date, start, end, customer, people, tenders, bookingId }) → { channel, title, body, url, subject, lines }
 *   requestNotice({ resourceName, date, start, end, customer, people, extras, amountCents })                → the notice of a visitor whose payment lapsed and who asks the owner to follow up (the slot is not held)
 *   refundNotice({ resourceName, date, start, end, name, amountCents, reason })           → the same, for a payment the plugin could not honour
 */

const CHANNEL = 'online-sales';
const CHANNEL_LABEL = 'Bons cadeaux et séances en ligne';

const amountText = (cents) => {
  const whole = String(Math.trunc(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${whole}${cents % 100 ? `,${String(cents % 100).padStart(2, '0')}` : ''} €`;
};

const dayOf = (date) => new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
}).format(new Date(`${date}T12:00:00Z`));

/** « Marie Dupont » → « Marie D. »: the first word and the initial of the last. */
function shortName(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  return words.length === 1 ? words[0] : `${words[0]} ${[...words[words.length - 1]][0].toUpperCase()}.`;
}

/** How the session was settled: « 90 € payés », « bon cadeau n° 0042 », « bon cadeau n° 0042 + 40 € payés ». */
function settlementOf(tenders) {
  const prepaid = tenders.filter((t) => t.method === 'prepaid').map((t) => `${String(t.label || '').toLowerCase()} n° ${t.ref}`);
  const cardCents = tenders.filter((t) => t.method === 'card').reduce((sum, t) => sum + t.amountCents, 0);
  return [...prepaid, ...(cardCents > 0 ? [`${amountText(cardCents)} payés`] : [])].join(' + ');
}

const slotOf = (date, start, end) => `${dayOf(date)} · ${start} – ${end}`;

function bookedNotice({
  resourceName, date, start, end, customer = {}, people = null, tenders = [], bookingId,
}) {
  const settlement = settlementOf(tenders);
  const prepaid = tenders.find((t) => t.method === 'prepaid' && t.label);
  const event = prepaid ? `Réservation via ${prepaid.label.toLowerCase()}` : 'Séance réservée en ligne';
  const party = people ? `${people} pers.` : '';
  return {
    channel: CHANNEL,
    title: `${event} · ${resourceName}`,
    body: [slotOf(date, start, end), [shortName(customer.name), party].filter(Boolean).join(', '), settlement].filter(Boolean).join(' · '),
    url: `/passages/${Number(bookingId)}`,
    subject: `${event} : ${resourceName}, ${dayOf(date)}`,
    lines: [
      resourceName,
      slotOf(date, start, end),
      ...(people ? [`${people} personne${people > 1 ? 's' : ''}`] : []),
      '',
      `Client : ${customer.name || '—'}`,
      `E-mail : ${customer.email || '—'} · Tél. : ${customer.phone || '—'}`,
      ...(settlement ? [`Règlement : ${settlement}`] : []),
    ],
  };
}

function refundNotice({
  resourceName, date, start, end, name, amountCents, reason,
}) {
  return {
    channel: CHANNEL,
    title: `Paiement à rembourser · ${resourceName}`,
    body: `${slotOf(date, start, end)} · ${shortName(name)}, ${amountText(amountCents)} payés : ${reason}.`,
    url: '',
    subject: `Paiement à rembourser : ${resourceName}, ${dayOf(date)}`,
    lines: [
      `Une séance payée en ligne n’a pas pu être réservée : ${reason}.`,
      'Le paiement est signalé « à rembourser » dans GuestFlow.',
      '',
      resourceName,
      slotOf(date, start, end),
      `Client : ${name || '—'}`,
      `Montant payé : ${amountText(amountCents)}`,
    ],
  };
}

function requestNotice({
  resourceName, date, start, end, customer = {}, people = null, extras = [], amountCents,
}) {
  const party = people ? `${people} pers.` : '';
  return {
    channel: CHANNEL,
    title: `Demande de séance · ${resourceName}`,
    body: [slotOf(date, start, end), [shortName(customer.name), party].filter(Boolean).join(', '), `${amountText(amountCents)} annoncés`].filter(Boolean).join(' · '),
    url: '',
    subject: `Demande de séance : ${resourceName}, ${dayOf(date)}`,
    lines: [
      'Le paiement n’a pas abouti et le client demande qu’on revienne vers lui. Le créneau n’est pas bloqué : à réserver à la main si possible.',
      '',
      resourceName,
      slotOf(date, start, end),
      ...(people ? [`${people} personne${people > 1 ? 's' : ''}`] : []),
      ...(extras.length ? [`Options : ${extras.join(', ')}`] : []),
      `Montant annoncé : ${amountText(amountCents)}`,
      '',
      `Client : ${customer.name || '—'}`,
      `E-mail : ${customer.email || '—'} · Tél. : ${customer.phone || '—'}`,
    ],
  };
}

/**
 * Rule 13 of specs/emails/outside-stay-email-log.md — an e-mail the customer was owed did not leave and nothing retries it: told at once, with where to send it again.
 */
function mailFailedNotice({ label, name, date }) {
  const sentence = `${label} pour ${name}, ${dayOf(date)} — à renvoyer depuis l’historique des e-mails.`;
  return {
    channel: CHANNEL,
    title: 'E-mail non envoyé',
    body: sentence,
    url: '/emails/historique?status=failed',
    subject: `E-mail non envoyé : ${label}, ${name}`,
    lines: [sentence],
  };
}

module.exports = {
  CHANNEL, CHANNEL_LABEL, bookedNotice, requestNotice, refundNotice, mailFailedNotice, amountText, dayOf,
};
