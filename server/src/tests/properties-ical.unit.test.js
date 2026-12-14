const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizePlatformKey,
  parseIcalDate,
  parseAdultsFromText,
  parseGuestName,
  resolveIcalClientIdentity,
  isUnavailableIcalEvent,
  parseIcsEvents,
  buildEventHash,
  normalizeIcalSummary,
  shouldSkipIcalReservationUpdate,
  buildIcalCreationHistoryChanges,
} = require('../domains/calendar/utils/icalParser');

test('normalizePlatformKey sanitizes labels', () => {
  assert.equal(normalizePlatformKey(' Booking.com '), 'booking-com');
  assert.equal(normalizePlatformKey('Abritel FR'), 'abritel-fr');
});

test('parseIcalDate handles date-only and UTC date-time formats', () => {
  assert.equal(parseIcalDate('20260410', true), '2026-04-10');
  // 2026-10-18 (specs/platforms/ical-import-hardening.md rule 7): 10/04 23:00Z is 11/04 at 01:00 in Paris.
  assert.equal(parseIcalDate('20260410T230000Z', false), '2026-04-11');
  assert.equal(parseIcalDate('20260410T200000Z', false), '2026-04-10');
});

test('parseAdultsFromText extracts adults count from iCal text', () => {
  assert.equal(parseAdultsFromText('Reservation - 3 adultes', ''), 3);
  assert.equal(parseAdultsFromText('Booking', 'Guests: 2'), 2);
  assert.equal(parseAdultsFromText('No count', ''), 1);
});

test('parseGuestName returns a sane fallback and strips platform words', () => {
  const a = parseGuestName('Airbnb - Jean Dupont', '');
  assert.equal(a.firstName, 'Jean');
  assert.equal(a.lastName, 'Dupont');
  assert.equal(a.isFallback, false);

  const b = parseGuestName('', '');
  assert.equal(b.firstName, '');
  assert.equal(b.lastName, '');
  assert.equal(b.isFallback, true);
});

test('resolveIcalClientIdentity uses platform label for fallback iCal clients', () => {
  const identity = resolveIcalClientIdentity({ firstName: '', lastName: '', isFallback: true }, 'Booking');
  assert.equal(identity.firstName, 'Ical');
  assert.equal(identity.lastName, 'Booking');

  const namedIdentity = resolveIcalClientIdentity({ firstName: 'Jean', lastName: 'Dupont', isFallback: false }, 'Booking');
  assert.equal(namedIdentity.firstName, 'Jean');
  assert.equal(namedIdentity.lastName, 'Dupont');
});

test('isUnavailableIcalEvent detects common unavailable markers', () => {
  assert.equal(isUnavailableIcalEvent('Not available', ''), true);
  assert.equal(isUnavailableIcalEvent('Unavailable', ''), true);
  assert.equal(isUnavailableIcalEvent('Indisponible', ''), true);
  assert.equal(isUnavailableIcalEvent('Réservation confirmée', ''), false);
  assert.equal(isUnavailableIcalEvent('Airbnb (Not available)', ''), true);
});

test('isUnavailableIcalEvent detects "Closed Period" — Airbnb host-block label (2026-06-06)', () => {
  // Airbnb labels host-blocked date ranges as "Closed - Not available" or simply
  // "Closed Period". Pre-fix the regex only matched "Not available", missing the
  // bare "Closed Period" variant — Adrien reported one such event sneaking in.
  assert.equal(isUnavailableIcalEvent('Closed Period', ''), true);
  assert.equal(isUnavailableIcalEvent('closed period', ''), true);
  assert.equal(isUnavailableIcalEvent('Closed-Period', ''), true);
  assert.equal(isUnavailableIcalEvent('Closed   Period', ''), true);
  // Match in DESCRIPTION too, not just SUMMARY.
  assert.equal(isUnavailableIcalEvent('Airbnb', 'Reason: Closed Period'), true);
  // Not a false-positive on similar but unrelated phrasings.
  assert.equal(isUnavailableIcalEvent('Closed door key on arrival', ''), false);
});

test('parseIcsEvents parses VEVENT and ignores CANCELLED events', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:event-1',
    'DTSTART;VALUE=DATE:20260412',
    'DTEND;VALUE=DATE:20260415',
    'SUMMARY:Booking - Alice Martin',
    'DESCRIPTION:Adults: 2',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:event-2',
    'DTSTART;VALUE=DATE:20260420',
    'DTEND;VALUE=DATE:20260422',
    'SUMMARY:Blocked',
    'STATUS:CANCELLED',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:event-3',
    'DTSTART;VALUE=DATE:20260423',
    'DTEND;VALUE=DATE:20260425',
    'SUMMARY:Not available',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const events = parseIcsEvents(ics);
  assert.equal(events.length, 1);
  assert.equal(events[0].uid, 'event-1');
  assert.equal(events[0].startDate, '2026-04-12');
  assert.equal(events[0].endDate, '2026-04-15');
  assert.equal(events[0].adults, 2);
});

test('parseIcsEvents ignores Airbnb (Not available) placeholder event', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'DTSTAMP:20260409T080006Z',
    'DTSTART;VALUE=DATE:20270409',
    'DTEND;VALUE=DATE:20270410',
    'SUMMARY:Airbnb (Not available)',
    'UID:7f662ec65913-11698f2428a90dbb5cfd91ee9cb65c80@airbnb.com',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const events = parseIcsEvents(ics);
  assert.equal(events.length, 0);
});

test('buildEventHash is stable for same payload and changes when event changes', () => {
  const base = {
    uid: 'abc',
    startDate: '2026-04-01',
    endDate: '2026-04-03',
    summary: 'John Doe',
    description: 'Adults:2',
    adults: 2,
  };
  const hashA = buildEventHash(base);
  const hashB = buildEventHash({ ...base });
  const hashC = buildEventHash({ ...base, endDate: '2026-04-04' });

  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashC);
});

test('normalizeIcalSummary removes accents and punctuation for fallback matching', () => {
  assert.equal(normalizeIcalSummary('Réservation - Jean DUPONT (#123)'), 'reservation jean dupont 123');
  assert.equal(normalizeIcalSummary('  Airbnb, Marie   Curie  '), 'airbnb marie curie');
  assert.equal(normalizeIcalSummary(''), '');
});

test('shouldSkipIcalReservationUpdate blocks updates for locked iCal reservations only', () => {
  assert.equal(shouldSkipIcalReservationUpdate({ sourceType: 'ical', icalSyncLocked: 1 }), true);
  assert.equal(shouldSkipIcalReservationUpdate({ sourceType: 'ical', icalSyncLocked: 0 }), false);
  assert.equal(shouldSkipIcalReservationUpdate({ sourceType: 'manual', icalSyncLocked: 1 }), false);
  assert.equal(shouldSkipIcalReservationUpdate(null), false);
});

test('buildIcalCreationHistoryChanges includes platform and event uid', () => {
  const changes = buildIcalCreationHistoryChanges({ platformLabel: 'Airbnb', name: 'Mon flux Airbnb' }, 'uid-123');
  assert.equal(Array.isArray(changes), true);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].label, 'Origine');
  assert.equal(changes[0].to, 'Import iCal (Airbnb)');
  assert.equal(changes[1].label, 'UID iCal');
  assert.equal(changes[1].to, 'uid-123');
});
