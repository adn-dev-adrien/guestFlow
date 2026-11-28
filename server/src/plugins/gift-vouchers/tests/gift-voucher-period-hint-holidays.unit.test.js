// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 11 (loop R12, 2026-11-28) — the week hint warns that a public holiday (and, in the evening, its eve) is priced as the week-end,
// as `periodOf` does; the week-end hints already name the holidays.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const campaignRules = require('../campaignRules');

const ids = fx.seedCatalogue();
const { api, db } = fx.openShop();
db.prepare('UPDATE resources SET hourlyExternalWeekendDayRate = 70, hourlyExternalWeekendEveningRate = 90 WHERE id = ?').run(ids.bath);

const hintsOf = async (band, slug) => {
  const checked = campaignRules.validateCampaign(fx.bathCampaign(ids, {
    slug, name: slug, composition: { resourceId: ids.bath, band, minutes: 60, options: [] }, addOns: [], periods: ['week', 'weekend'],
  }), fx.rulesContext(api));
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  api.campaigns.insert(checked.value);
  const { campaigns } = await api.offerService.offer();
  return Object.fromEntries(campaigns.find((c) => c.slug === slug).periods.map((p) => [p.period, p.hint]));
};

test('rule 11 — the day week hint excludes the public holidays', async () => {
  const hints = await hintsOf('day', 'hint-jour');
  assert.match(hints.week, /^Semaine : du lundi au vendredi en journée, hors jours fériés\./);
});

test('rule 11 — the evening week hint excludes the public holidays and their eve', async () => {
  const hints = await hintsOf('evening', 'hint-soir');
  assert.match(hints.week, /^Semaine : du lundi au jeudi en soirée, hors jours fériés et veilles de jours fériés\./);
});
