// specs/resources/outside-booking-fiche-page.md rule 31 — « Total options » of the SAS's Options step is the server's `totals.optionsCents`: the extras on the visit, stored and
// being added, at their priced amount; the session line is not part of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./visitFixture');

test('rule 31 — no extra: optionsCents is 0, the session alone makes the total', async () => {
  const id = f.book();
  const opened = await f.call('getVisit', { id });
  assert.equal(opened.body.totals.optionsCents, 0);
  assert.ok(opened.body.totals.totalCents > 0);
});

test('rule 31 — a stored extra and an offered one: optionsCents counts what is priced, an offered extra counts 0', async () => {
  const id = f.book();
  await f.call('commit', { id, body: { extras: [f.extra(f.beer, 2)], payment: null } });
  const stored = await f.call('getVisit', { id });
  const beer = stored.body.lines.find((line) => line.kind === 'extra');
  assert.equal(stored.body.totals.optionsCents, beer.totalCents);
  const quoted = await f.call('quote', { id, body: { extras: [f.extra(f.beer, 1, { offered: true })] } });
  assert.equal(quoted.code, 200, JSON.stringify(quoted.body));
  assert.equal(quoted.body.totals.optionsCents, beer.totalCents);
});
