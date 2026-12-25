// specs/pricing/closures-absences-split.md rule 12 — the bath's line of the absence dialog: the window with the longest heat-up.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createAbsenceImpact } = require('../absenceImpactModel');

test('rule 12 — no resource, no bath line; then the window runs to the end plus the longest heat-up', () => {
  const range = { startAt: '2027-01-25T09:00', endAt: '2027-01-25T18:00' }; // date-literal-ok: the suite's own data
  const impact = createAbsenceImpact(fx.db);
  fx.db.prepare('DELETE FROM resources').run();
  assert.deepEqual(impact.impactOf(range).effects, []);
  fx.newResource({ heatUpMinutes: 300 });
  fx.newResource({ heatUpMinutes: 120 });
  assert.deepEqual(impact.impactOf(range).effects, [
    'Bain : aucune séance qui commence entre lun. 25 janv. 9 h et lun. 25 janv. 23 h (chauffe de 5 h comprise).',
  ]);
});
