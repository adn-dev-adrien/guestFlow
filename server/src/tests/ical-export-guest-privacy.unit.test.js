// specs/platforms/ical-export-guest-privacy.md — the public iCal feed of a property says « Réservé » on its
// dates and nothing about the guest: every platform subscribed to it reads it.
const test = require('node:test');
const assert = require('node:assert/strict');

const icalModel = require('../domains/calendar/models/icalModel');
const { testDb, property, client, reservation } = require('./testDb');

function freshModel() {
  const db = testDb();
  property(db, { id: 1, name: 'La Granja' });
  client(db, { id: 1, firstName: 'Marie', lastName: 'Vasseur', email: 'm.vasseur@example.fr', phone: '+33612345678' });
  client(db, { id: 2, firstName: 'Hugo', lastName: 'Lambert', email: 'hugo.lambert@guest.booking.com', phone: null });
  reservation(db, { propertyId: 1, clientId: 1, startDate: '2027-07-10', endDate: '2027-07-13', platform: 'Airbnb', adults: 4, children: 2, notes: 'Code portail 1234' });
  reservation(db, { propertyId: 1, clientId: 2, startDate: '2027-08-01', endDate: '2027-08-05', platform: 'Booking', adults: 2, children: 0, notes: '' });
  return icalModel.buildModel(db);
}

const events = (ics) => ics.split('BEGIN:VEVENT').slice(1).map((block) => block.split('END:VEVENT')[0].trim().split('\r\n'));
const valueOf = (lines, key) => {
  const line = lines.find((l) => l.startsWith(`${key}:`) || l.startsWith(`${key};`));
  return line ? line.slice(line.indexOf(':') + 1) : null;
};

test('specs/platforms/ical-export-guest-privacy.md rule 1: every stay reads « Réservé », whoever the guest and whatever the platform', () => {
  const found = events(freshModel().exportProperty(1));
  assert.equal(found.length, 2);
  found.forEach((lines) => assert.equal(valueOf(lines, 'SUMMARY'), 'Réservé'));
});

test('specs/platforms/ical-export-guest-privacy.md rule 2: no name, e-mail, phone, platform, party or note reaches the feed', () => {
  const ics = freshModel().exportProperty(1);
  ['Marie', 'Vasseur', 'm.vasseur@example.fr', '+33612345678', 'Hugo', 'Lambert', 'guest.booking.com',
    'Airbnb', 'Booking', 'Adultes', 'Code portail', 'ATTENDEE', 'DESCRIPTION', 'mailto:']
    .forEach((needle) => assert.equal(ics.includes(needle), false, `${needle} leaked into the feed`));
});

test('specs/platforms/ical-export-guest-privacy.md rule 3: the UID and the dates keep their shape, so a platform updates the same block', () => {
  const [first] = events(freshModel().exportProperty(1));
  assert.equal(valueOf(first, 'UID'), 'reservation-1@guestflow.local');
  assert.equal(valueOf(first, 'DTSTART').replace(/^.*:/, ''), '20270710');
  assert.equal(valueOf(first, 'DTEND').replace(/^.*:/, ''), '20270713');
  assert.equal(valueOf(first, 'TRANSP'), 'OPAQUE');
});
