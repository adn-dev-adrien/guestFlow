// specs/pricing/closures-absences-split.md rules 12, 14 — the session lines of the absence dialog: one per resource sold by the hour, its own name and heat-up.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createAbsenceImpact } = require('../absenceImpactModel');

test('rule 12 — no hourly resource, no line; then one line per resource sold by the hour, under its own name and with its own heat-up', () => {
  const range = { startAt: '2027-01-25T09:00', endAt: '2027-01-25T18:00' }; // date-literal-ok: the suite's own data
  const impact = createAbsenceImpact(fx.db);
  fx.db.prepare('DELETE FROM resources').run();
  assert.deepEqual(impact.impactOf(range).effects, []);
  fx.newResource({ name: 'Sauna', heatUpMinutes: 300 });
  fx.newResource({ name: 'Spa', heatUpMinutes: 120 });
  fx.newResource({ name: 'Lit bébé', priceType: 'per_stay', heatUpMinutes: 600 });
  assert.deepEqual(impact.impactOf(range).effects, [
    'Sauna : aucune séance qui commence entre lun. 25 janv. 9 h et lun. 25 janv. 23 h (chauffe de 5 h comprise).',
    'Spa : aucune séance qui commence entre lun. 25 janv. 9 h et lun. 25 janv. 20 h (chauffe de 2 h comprise).',
  ]);
});

test('rule 12 — a resource not sold by the hour alone gives no line', () => {
  const impact = createAbsenceImpact(fx.db);
  fx.db.prepare('DELETE FROM resources').run();
  fx.newResource({ name: 'Lit bébé', priceType: 'per_stay' });
  assert.deepEqual(impact.impactOf({ startAt: '2027-01-25T09:00', endAt: '2027-01-25T18:00' }).effects, []); // date-literal-ok: the suite's own data
});
