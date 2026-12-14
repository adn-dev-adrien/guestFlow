// specs/emails/stay-confirmation-calendar-invitation.md rules 1-2 — the generic calendar invitation: an event already described → an iCalendar request or cancel.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildCalendarInvitation, foldLine, escapeText, parisToUtc } = require('../domains/calendar/utils/calendarInvitation');

const NOW = new Date('2026-12-07T14:00:00Z'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
const EVENT = {
  uid: 'stay-12',
  startDate: '2026-12-11', // date-literal-ok: a pure input — the day is only formatted
  startTime: '16:00',
  endDate: '2026-12-14', // date-literal-ok: a pure input — the day is only formatted
  endTime: '11:00',
  summary: 'Séjour à la Granja · Domaine Solio',
  location: '215 Côte de Japperenard, 07290 Satillieu',
  position: '45.1615892, 4.6299588',
  description: 'Arrivée le vendredi.\nDépart le lundi.',
  url: 'https://www.google.com/maps/dir/?api=1&destination=45.1,4.6',
  attendee: { name: 'Camille Martin', email: 'camille@exemple.fr' },
  filename: 'sejour-la-granja-2026-12-11.ics', // date-literal-ok: a file name
};
const HOUSE = { name: 'Domaine Solio', email: 'contact@domainesolio.com' };
const build = (over = {}, event = {}) => buildCalendarInvitation({
  product: 'Stay', lang: 'fr', now: NOW, house: HOUSE, event: { ...EVENT, ...event }, ...over,
});
const unfolded = (content) => content.replace(/\r\n /g, '').split('\r\n');

test('rule 1 — start and end may fall on different days, each at its own Paris wall clock', () => {
  const lines = unfolded(build().content);
  assert.ok(lines.includes('DTSTART;TZID=Europe/Paris:20261211T160000'));
  assert.ok(lines.includes('DTEND;TZID=Europe/Paris:20261214T110000'));
  assert.ok(lines.includes('TZID:Europe/Paris'));
});

test('rule 1 — CRLF everywhere, the PRODID names the product and the language, the file keeps its name', () => {
  const ics = build();
  assert.equal(ics.filename, EVENT.filename);
  assert.match(ics.content, /^BEGIN:VCALENDAR\r\n/);
  assert.ok(ics.content.endsWith('END:VCALENDAR\r\n'));
  assert.equal(ics.content.replace(/\r\n/g, '').includes('\n'), false);
  assert.ok(ics.content.includes('PRODID:-//GuestFlow//Stay//FR'));
  assert.ok(build({ lang: 'en' }).content.includes('PRODID:-//GuestFlow//Stay//EN'));
});

test('rule 2 — a request is METHOD:REQUEST, STATUS:CONFIRMED, UID <uid>@guestflow, RSVP=FALSE', () => {
  const ics = build();
  const lines = unfolded(ics.content);
  assert.equal(ics.method, 'REQUEST');
  assert.ok(lines.includes('METHOD:REQUEST') && lines.includes('STATUS:CONFIRMED'));
  assert.ok(lines.includes('UID:stay-12@guestflow'));
  assert.ok(lines.some((l) => l.startsWith('ATTENDEE;') && l.includes('RSVP=FALSE') && l.endsWith('mailto:camille@exemple.fr')));
  assert.ok(lines.includes('ORGANIZER;CN="Domaine Solio":mailto:contact@domainesolio.com'));
});

test('rule 2 — a cancel keeps the UID, says CANCELLED with the given SEQUENCE, and carries no description nor reminder', () => {
  const ics = build({ method: 'CANCEL' }, { sequence: 2, reminderDayBefore: true });
  const lines = unfolded(ics.content);
  assert.equal(ics.method, 'CANCEL');
  assert.ok(lines.includes('METHOD:CANCEL') && lines.includes('STATUS:CANCELLED'));
  assert.ok(lines.includes('UID:stay-12@guestflow') && lines.includes('SEQUENCE:2'));
  assert.equal(lines.some((l) => l.startsWith('DESCRIPTION')), false);
  assert.equal(lines.includes('BEGIN:VALARM'), false);
  assert.equal(lines.includes('STATUS:CONFIRMED'), false);
});

test('rule 1 — the SEQUENCE is 0 unless a whole number above it is given', () => {
  assert.ok(unfolded(build().content).includes('SEQUENCE:0'));
  assert.ok(unfolded(build({}, { sequence: 3 }).content).includes('SEQUENCE:3'));
  assert.ok(unfolded(build({}, { sequence: -1 }).content).includes('SEQUENCE:0'));
});

test('rule 1 — GEO, the Apple pin and the travel advisory come only with a position', () => {
  const withPin = unfolded(build().content);
  assert.ok(withPin.includes('GEO:45.1615892;4.6299588'));
  assert.ok(withPin.some((l) => l.startsWith('X-APPLE-STRUCTURED-LOCATION') && l.endsWith('geo:45.1615892,4.6299588')));
  assert.ok(withPin.includes('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC'));
  const without = unfolded(build({}, { position: '' }).content);
  assert.equal(without.some((l) => l.startsWith('GEO') || l.startsWith('X-APPLE')), false);
  assert.ok(without.includes('LOCATION:215 Côte de Japperenard\\, 07290 Satillieu'));
});

test('rule 1 — the reminder the day before at 18 h exists only when asked, and only while it is ahead', () => {
  const without = unfolded(build().content);
  assert.equal(without.includes('BEGIN:VALARM'), false);
  const asked = unfolded(build({}, { reminderDayBefore: true }).content);
  assert.ok(asked.includes('BEGIN:VALARM'));
  // 17:00 → 16:00 of the next day: 22 h before.
  assert.ok(asked.includes(`TRIGGER;RELATED=START:-PT${22 * 60}M`));
  const past = unfolded(build({ now: new Date('2026-12-10T20:00:00Z') }, { reminderDayBefore: true }).content); // date-literal-ok: an injected clock
  assert.equal(past.includes('BEGIN:VALARM'), false);
});

test('rule 1 — the reminder stays the same instant across the DST change (relative trigger)', () => {
  const asked = unfolded(build({ now: new Date('2026-10-20T08:00:00Z') }, { startDate: '2026-10-25', startTime: '10:00', endDate: '2026-10-27', endTime: '10:00', reminderDayBefore: true }).content); // date-literal-ok: a pure input, the DST week
  // 24 Oct 18:00 (summer time) → 25 Oct 10:00 (winter time) crosses the autumn change: 17 h elapsed, not 16 h.
  assert.ok(asked.includes(`TRIGGER;RELATED=START:-PT${17 * 60}M`));
  assert.equal(parisToUtc('2026-10-25', '12:00').toISOString(), '2026-10-25T11:00:00.000Z'); // date-literal-ok: the DST instant under test
  assert.equal(parisToUtc('2026-10-24', '12:00').toISOString(), '2026-10-24T10:00:00.000Z'); // date-literal-ok: the DST instant under test
});

test('rule 1 — a name or an address with ; , or accents is escaped, long lines are folded at 75 octets', () => {
  assert.equal(escapeText('a;b,c\\d\ne'), 'a\\;b\\,c\\\\d\\ne');
  const long = build({}, { summary: `Séjour à l’Éléphant; ${'é'.repeat(80)}` });
  for (const line of long.content.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, line);
  assert.ok(unfolded(long.content).some((l) => l.startsWith('SUMMARY:Séjour à l’Éléphant\\; ')));
  const folded = foldLine('X'.repeat(200));
  assert.ok(folded.split('\r\n').every((l, i) => (i === 0 ? l.length <= 75 : l.startsWith(' ') && l.length <= 75)));
});

test('rule 1 — nothing to say when the start or the end is missing', () => {
  assert.equal(build({}, { endTime: '' }), null);
  assert.equal(build({}, { startDate: '' }), null);
  assert.equal(build({}, { uid: '' }), null);
});

test('rule 1 — the organizer falls back on the sender, and the attendee is left out without an address', () => {
  const lines = unfolded(buildCalendarInvitation({
    product: 'Stay', now: NOW, house: { name: 'Domaine Solio', email: '' }, fromAddress: 'no-reply@solio.fr', event: { ...EVENT, attendee: null },
  }).content);
  assert.ok(lines.includes('ORGANIZER;CN="Domaine Solio":mailto:no-reply@solio.fr'));
  assert.equal(lines.some((l) => l.startsWith('ATTENDEE')), false);
});
