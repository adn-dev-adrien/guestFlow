// specs/guest-app/guest-app-bath-home-scheduling.md rule 26 — the home's bath card warns of the heat-up, from the resource's own
// « Montée en chauffe » and « Prévenance client », while no session is placed yet.
const test = require('node:test');
const assert = require('node:assert/strict');

const { cardView, ownedOf } = require('../bathPlan');

const view = (over) => cardView({
  resource: { id: 2, name: 'Bain nordique' }, owned: ownedOf({}), upcoming: [], bookable: true, rates: { day: 30, evening: 50 },
  priceLabel: (n) => `${n} €`, sessionLabel: (s) => `${s.date} ${s.start}`, heatUpMinutes: 300, ...over,
});

test('rule 26 — the offer and the hours to schedule carry the warning with the resource\'s heat-up', () => {
  assert.equal(view({}).notice, 'Le bain met 5 h à chauffer : réservez votre séance à l’avance.');
  assert.equal(view({ owned: ownedOf({ freeMinutesLeft: 60 }) }).notice, 'Le bain met 5 h à chauffer : réservez votre séance à l’avance.');
  assert.equal(view({ firstSlotToday: '20:00', heatUpMinutes: 90 }).notice, 'Le bain met 1 h 30 à chauffer : réservez votre séance à l’avance.');
  assert.equal(view({ lang: 'en' }).notice, 'The bath takes 5 h to heat up: book your session ahead.');
});

test('rule 26 — a customer notice longer than the heat-up is the lead announced; a shorter one changes nothing', () => {
  assert.equal(view({ noticeHours: 7 }).notice, 'Le bain met 5 h à chauffer : réservez au moins 7 h à l’avance.');
  assert.equal(view({ noticeHours: 7, lang: 'en' }).notice, 'The bath takes 5 h to heat up: book at least 7 h ahead.');
  assert.equal(view({ noticeHours: 2 }).notice, 'Le bain met 5 h à chauffer : réservez votre séance à l’avance.', 'the stricter of the two wins');
});

test('rule 26 — no warning without a heat-up, nor once a session is placed', () => {
  assert.equal(view({ heatUpMinutes: 0, noticeHours: 2 }).notice, null);
  assert.equal(view({ heatUpMinutes: undefined }).notice, null);
  // date-literal-ok: a pure function; `now` is passed in, nothing compares with today.
  assert.equal(view({ upcoming: [{ date: '2026-11-15', start: '18:00', end: '19:00' }] }).notice, null);
});
