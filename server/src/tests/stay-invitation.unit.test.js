// specs/emails/stay-confirmation-calendar-invitation.md rules 4-8 — the stay's event: one block from arrival to departure, the arrival address, no reminder.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildStayInvitation } = require('../domains/reservations/utils/stayInvitation');

const SETTINGS = {
  companyName: 'Domaine Solio',
  companyAddress: '215 Côte de Japperenard\n07290 Satillieu',
  companyEmail: 'contact@domainesolio.com',
  companyPhone: '06 15 73 93 37',
  companyPosition: '45.1615892, 4.6299588',
};
const NOW = new Date('2026-12-07T14:00:00Z'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
const STAY = {
  reservationId: 12, startDate: '2026-12-11', endDate: '2026-12-14', attendee: { name: 'Camille Martin', email: 'camille@exemple.fr' }, sequence: 0, // date-literal-ok: a pure input, the days are only formatted
};
const VARS = {
  propertyWithArticle: 'à la Granja',
  propertyName: 'La Granja',
  propertyAddress: '215 Côte de Japperenard, 07290 Satillieu',
  startDate: 'vendredi 11 décembre 2026',
  endDate: 'lundi 14 décembre 2026',
  checkInTime: '16:00',
  checkOutTime: '11:00',
  checkInLabel: '16 h',
  checkOutLabel: '11 h',
  companyPhone: '06 15 73 93 37',
  stayAppUrl: 'https://sejour.example.com/s/AbCdEf',
};
const build = (over = {}) => buildStayInvitation({
  lang: 'fr', now: NOW, settings: SETTINGS, stay: STAY, vars: VARS, fromAddress: 'no-reply@solio.fr', ...over,
});
const unfolded = (ics) => ics.content.replace(/\r\n /g, '').split('\r\n');
const line = (ics, key) => unfolded(ics).find((l) => l.startsWith(key));

test('rule 5 — title « Séjour {{propertyWithArticle}} · company », in English « Stay at … », composed name as the mail', () => {
  assert.ok(unfolded(build()).includes('SUMMARY:Séjour à la Granja · Domaine Solio'));
  assert.ok(unfolded(build({ lang: 'en', vars: { ...VARS, propertyWithArticle: 'the Granja' } })).includes('SUMMARY:Stay at the Granja · Domaine Solio'));
  assert.ok(unfolded(build({ vars: { ...VARS, propertyWithArticle: 'au Domaine Solio' } })).includes('SUMMARY:Séjour au Domaine Solio · Domaine Solio'));
});

test('rule 5 — one block: arrival at check-in, departure at check-out, UID stay-<id>, REQUEST and CONFIRMED', () => {
  const ics = build();
  const lines = unfolded(ics);
  assert.equal(ics.method, 'REQUEST');
  assert.ok(lines.includes('DTSTART;TZID=Europe/Paris:20261211T160000'));
  assert.ok(lines.includes('DTEND;TZID=Europe/Paris:20261214T110000'));
  assert.ok(lines.includes('UID:stay-12@guestflow') && lines.includes('STATUS:CONFIRMED') && lines.includes('SEQUENCE:0'));
});

test('rule 5 — no hour on either side → no invitation', () => {
  assert.equal(build({ vars: { ...VARS, checkInTime: '' } }), null);
  assert.equal(build({ vars: { ...VARS, checkOutTime: '' } }), null);
});

test('rule 6 — no reminder on the stay, whatever the date', () => {
  assert.equal(unfolded(build()).includes('BEGIN:VALARM'), false);
  assert.equal(unfolded(build({ now: new Date('2026-12-01T08:00:00Z') })).includes('BEGIN:VALARM'), false); // date-literal-ok: an injected clock
});

test('rule 5 — at the house: LOCATION is the mail\'s address, with the pin and the directions to the GPS position', () => {
  const lines = unfolded(build());
  assert.ok(lines.includes('LOCATION:215 Côte de Japperenard\\, 07290 Satillieu'));
  assert.ok(lines.includes('GEO:45.1615892;4.6299588'));
  assert.ok(lines.includes('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC'));
  assert.ok(lines.includes('URL:https://www.google.com/maps/dir/?api=1&destination=45.1615892,4.6299588&travelmode=driving'));
});

test('rule 5 — a property elsewhere carries its own address only: no GEO, no pin, a map link of that address', () => {
  const lines = unfolded(build({ vars: { ...VARS, propertyAddress: '3 rue du Lac, 74000 Annecy' } }));
  assert.ok(lines.includes('LOCATION:3 rue du Lac\\, 74000 Annecy'));
  assert.equal(lines.some((l) => l.startsWith('GEO') || l.startsWith('X-APPLE')), false);
  assert.ok(lines.some((l) => l.startsWith('URL:https://www.google.com/maps/search/?api=1&query=')));
});

test('rule 5 — the address of the house typed with line breaks is still « the house » (compared on one line)', () => {
  const lines = unfolded(build({ settings: { ...SETTINGS, companyAddress: '215 Côte de Japperenard,\n07290 Satillieu\n' } }));
  assert.ok(lines.includes('GEO:45.1615892;4.6299588'));
});

test('rule 5 — description: arrival, departure, address, directions, the stay app when there is one, the phone; no price, no guests', () => {
  const description = line(build(), 'DESCRIPTION:');
  assert.ok(description.includes('Arrivée le vendredi 11 décembre 2026 à partir de 16 h.'));
  assert.ok(description.includes('Départ le lundi 14 décembre 2026 avant 11 h.'));
  assert.ok(description.includes('215 Côte de Japperenard\\, 07290 Satillieu'));
  assert.ok(description.includes('Itinéraire : https://www.google.com/maps/dir/'));
  assert.ok(description.includes('Votre appli séjour : https://sejour.example.com/s/AbCdEf'));
  assert.ok(description.includes('Une question ou un imprévu : 06 15 73 93 37'));
  assert.doesNotMatch(description, /€|adulte|personne/);
});

test('rule 5 — the hours read as the mail prints them, the raw clock only when no label was rendered', () => {
  assert.ok(line(build(), 'DESCRIPTION:').includes('à partir de 16 h.'));
  assert.ok(line(build({ vars: { ...VARS, checkInLabel: '' } }), 'DESCRIPTION:').includes('à partir de 16:00.'));
});

test('rule 5 — without a stay app or a phone, those lines are left out', () => {
  const description = line(build({ vars: { ...VARS, stayAppUrl: '', companyPhone: '' } }), 'DESCRIPTION:');
  assert.equal(description.includes('Votre appli séjour'), false);
  assert.equal(description.includes('Une question ou un imprévu'), false);
});

test('rule 5 — the English description speaks English', () => {
  const description = line(build({ lang: 'en', vars: { ...VARS, checkInLabel: '16:00', checkOutLabel: '11:00', startDate: 'Friday 11 December 2026', endDate: 'Monday 14 December 2026' } }), 'DESCRIPTION:');
  assert.ok(description.includes('Arrival on Friday 11 December 2026 from 16:00.'));
  assert.ok(description.includes('Departure on Monday 14 December 2026 before 11:00.'));
  assert.ok(description.includes('Directions: https://'));
  assert.ok(description.includes('Your stay app: https://sejour.example.com'));
  assert.ok(description.includes('A question or something unexpected: 06 15 73 93 37'));
});

test('rule 5 — the file is named sejour-<property>-<arrival>.ics, stay-… in English', () => {
  assert.equal(build().filename, 'sejour-la-granja-2026-12-11.ics'); // date-literal-ok: a file name
  assert.equal(build({ lang: 'en' }).filename, 'stay-la-granja-2026-12-11.ics'); // date-literal-ok: a file name
});

test('rule 5 — SEQUENCE is the number of earlier sent confirmations', () => {
  assert.ok(unfolded(build({ stay: { ...STAY, sequence: 2 } })).includes('SEQUENCE:2'));
});

test('rule 8 — the cancel keeps the stay UID, says METHOD:CANCEL and CANCELLED, with no description nor reminder', () => {
  const ics = build({ cancel: true, stay: { ...STAY, sequence: 2 } });
  const lines = unfolded(ics);
  assert.equal(ics.method, 'CANCEL');
  assert.ok(lines.includes('METHOD:CANCEL') && lines.includes('STATUS:CANCELLED'));
  assert.ok(lines.includes('UID:stay-12@guestflow') && lines.includes('SEQUENCE:2'));
  assert.equal(lines.some((l) => l.startsWith('DESCRIPTION')), false);
});

test('edge — a stay across the October DST change keeps each end at its own Paris offset', () => {
  const ics = build({ stay: { ...STAY, startDate: '2026-10-24', endDate: '2026-10-26' } }); // date-literal-ok: a pure input, the DST week
  const lines = unfolded(ics);
  assert.ok(lines.includes('DTSTART;TZID=Europe/Paris:20261024T160000') && lines.includes('DTEND;TZID=Europe/Paris:20261026T110000'));
  assert.ok(lines.includes('TZOFFSETTO:+0100') && lines.includes('TZOFFSETTO:+0200'));
});

test('edge — names and addresses with ; , and accents are escaped and folded', () => {
  const ics = build({ vars: { ...VARS, propertyWithArticle: `à l'Éléphant; ${'é'.repeat(70)}` } });
  for (const l of ics.content.split('\r\n')) assert.ok(Buffer.byteLength(l, 'utf8') <= 75);
  assert.ok(unfolded(ics).some((l) => l.startsWith("SUMMARY:Séjour à l'Éléphant\\; ")));
});
