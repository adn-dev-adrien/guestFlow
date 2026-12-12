// Shared fixture of the promo-codes suites (not a test file): an in-memory database with the plugin's tables, a model, a provider on a movable clock.
const Database = require('better-sqlite3');
const { MIGRATIONS } = require('../migrations');
const { create: createModel } = require('../model');
const { createProvider } = require('../provider');

// date-literal-ok: the suite runs on its own injected clock, never the real today
function build({ today = '2026-12-12', nowTime = '10:00', targets = [{ kind: 'lodging', label: 'Séjours', items: () => [{ id: 1, label: 'Gîte' }, { id: 2, label: 'Bains' }] }] } = {}) {
  const db = new Database(':memory:');
  MIGRATIONS.forEach((m) => m.up(db));
  const clock = { today, nowTime };
  let at = 1000;
  const model = createModel(db);
  const provider = createProvider({ model, clock: () => ({ ...clock }), declared: () => targets, now: () => at });
  return {
    db, model, provider, clock, targets, tick: (ms) => { at += ms; },
  };
}

const sample = (over = {}) => ({
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  code: 'NOEL25', mode: 'percent', value: 15, startsAt: '2026-12-01 00:00', endsAt: '2026-12-31 23:59', maxUses: null, note: '', targets: [{ kind: 'lodging', items: 'all' }], ...over,
});

module.exports = { build, sample };
