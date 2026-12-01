// specs/resources/outside-booking-fiche-page.md rules 39-40 — the departure SAS of a session: end-of-session options priced like the arrival's extras, the stay's priced Blanchisserie towels as
// missing items (rule 14.ter of the arrival-departure SAS), the settlement choice with the unpaid arrival complement recalled and collected with it, the departure mark and its journal line; the
// same window and roles as the arrival (rules 15-17, 33); `departureSasDone`, `departureSasLock` (reception only) and `departureDue` on every booking payload.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY, NEXT_DAY } = f;
const optionRef = (id) => `option:${id}`;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const departure = (id, body, user) => f.callPage('commitDeparture', { id, body, user });
const read = (id, user) => f.callPage('getDeparture', { id, user });
const addLinen = (label, price, category) => Number(f.db.prepare('INSERT INTO linen_priced_items (label, price, category, sortOrder) VALUES (?, ?, ?, 0)').run(label, price, category).lastInsertRowid);
f.sales.setExternalRate('options', 20);
const bathTowel = addLinen('Serviette de bain', 3, 'towel');
const bathrobe = addLinen('Peignoir', 12, 'towel');
const sheet = addLinen('Drap-housse', 8, 'bed');
const pay = (tenders, shortfall = null) => ({ paidAt: DAY, tenders, shortfall });
/** An arrived visit on a bath with the two drinks, its Séance paid by card. */
async function arrivedPaid(extra = {}) {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const out = await f.call('commit', { id, body: { payment: pay(f.card(5000)), ...extra } });
  assert.equal(out.code, 200, JSON.stringify(out.body));
  return id;
}

test('rule 39 — the departure payload: the resource\'s « Options proposées », the towel and bathrobe items of the Blanchisserie (no bed linen) with their price, nothing owed yet', async () => {
  const id = await arrivedPaid();
  const out = (await read(id)).body.departure;
  assert.deepEqual(out.options.map((o) => o.articleRef), [optionRef(f.beer), optionRef(f.lemonade)]);
  assert.deepEqual(out.missingItems.map((m) => [m.label, m.unitCents]).sort(), [['Peignoir', 1200], ['Serviette de bain', 300]]);
  assert.ok(!out.missingItems.some((m) => m.id === sheet));
  assert.deepEqual([out.departure.done, out.departure.arrived, out.sessionOwedCents, out.collect.totalCents], [false, true, 0, 0]);
});

test('rule 39 — « Valider et terminer »: options and missing items sold as « Complément de fin de séance », paid by card with the departure; departedAt and « Départ enregistré »', async () => {
  const id = await arrivedPaid();
  const done = await departure(id, {
    options: [{ articleRef: optionRef(f.beer), quantity: 1 }], missing: [{ itemId: bathTowel, quantity: 2 }], payment: pay(f.card(1250)),
  });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.departure.buckets.map((b) => [b.key, b.totalCents, b.paidCents]), [['seance', 5000, 5000], ['end', 1250, 1250]]);
  assert.equal(done.body.departure.departure.done, true);
  const page = await fiche(id);
  assert.deepEqual(page.lines.filter((l) => l.bucket === 'end').map((l) => [l.label, l.quantity, l.totalCents]).sort(), [['Bière locale', 1, 650], ['Serviette de bain', 2, 600]]);
  assert.ok(page.history.some((h) => h.text === 'Départ enregistré'));
  assert.equal(page.arrival.departedAt !== null, true);
  assert.equal(f.callHourly('getOne', { id }).body.departureSasDone, true);
});

test('rule 39 — the unpaid arrival complement is recalled and collected with the departure', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)], payment: pay(f.card(5000), { kind: 'due' }) } });
  const out = (await read(id)).body.departure;
  assert.deepEqual([out.collect.arrivalCents, out.collect.endCents, out.collect.totalCents], [400, 0, 400]);
  const done = await departure(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }], payment: pay(f.card(1050)) });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.departure.buckets.map((b) => [b.key, b.remainingCents]), [['seance', 0], ['arrival', 0], ['end', 0]]);
});

test('rule 39 — « Pas maintenant »: no payment, the end lines stay due and the departure is recorded', async () => {
  const id = await arrivedPaid();
  const done = await departure(id, { missing: [{ itemId: bathrobe, quantity: 1 }] });
  assert.equal(done.code, 200);
  assert.deepEqual(done.body.departure.buckets.find((b) => b.key === 'end').remainingCents, 1200);
  assert.equal(done.body.departure.departure.done, true);
});

test('rule 39 (amended) — a session still owed is collected with the departure: one payment pays the whole reste in sale order', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: {} });
  const before = (await read(id)).body.departure;
  assert.deepEqual([before.sessionOwedCents, before.collect.sessionCents, before.collect.totalCents], [5000, 5000, 5000]);
  const draft = (await f.callPage('departureQuote', { id, body: { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] } })).body.departure;
  assert.deepEqual([draft.collect.sessionCents, draft.collect.endCents, draft.collect.totalCents], [5000, 650, 5650]);
  const done = await departure(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }], payment: pay(f.card(5650)) });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.departure.buckets.map((b) => [b.key, b.remainingCents]), [['seance', 0], ['end', 0]]);
  assert.equal(done.body.departure.sessionOwedCents, 0);
  assert.notEqual(f.row(id).departedAt, null);
});

test('rule 39 — « Pas maintenant » at the departure leaves a session still owed owed, and the departure is recorded', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: {} });
  const recorded = await departure(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] });
  assert.equal(recorded.code, 200);
  assert.equal(recorded.body.departure.sessionOwedCents, 5000);
});

test('rule 39 — the quote prices a draft and writes nothing: the lines carry their bucket, the totals follow', async () => {
  const id = await arrivedPaid();
  const before = (await fiche(id)).lines.length;
  const quoted = await f.callPage('departureQuote', { id, body: { options: [{ articleRef: optionRef(f.lemonade), quantity: 2 }], missing: [{ itemId: bathrobe, quantity: 1 }] } });
  assert.equal(quoted.code, 200);
  const draft = quoted.body.departure;
  assert.deepEqual(draft.lines.filter((l) => l.draft).map((l) => [l.label, l.bucket, l.totalCents]).sort(), [['Limonade', 'end', 800], ['Peignoir', 'end', 1200]]);
  assert.deepEqual([draft.totals.totalCents, draft.collect.endCents, draft.quoted], [7000, 2000, true]);
  assert.equal((await fiche(id)).lines.length, before);
  assert.equal(f.row(id).departedAt, null);
});

test('rule 39 — the body is judged: unknown or bed items, quantities, duplicates, payment shape; a visit that did not arrive has no departure', async () => {
  const id = await arrivedPaid();
  const bad = [
    [{ missing: [{ itemId: 99999, quantity: 1 }] }, 'MISSING_ITEM_UNKNOWN', 400],
    [{ missing: [{ itemId: sheet, quantity: 1 }] }, 'MISSING_ITEM_UNKNOWN', 400],
    [{ missing: [{ itemId: bathTowel, quantity: 0 }] }, 'INVALID_PAYLOAD', 400],
    [{ missing: [{ itemId: bathTowel, quantity: 1.5 }] }, 'INVALID_PAYLOAD', 400],
    [{ missing: [{ itemId: bathTowel, quantity: 1 }, { itemId: bathTowel, quantity: 1 }] }, 'INVALID_PAYLOAD', 400],
    [{ options: 'x' }, 'INVALID_PAYLOAD', 400],
    [{ payment: 'x' }, 'INVALID_PAYLOAD', 400],
  ];
  for (const [body, code, status] of bad) {
    const refused = await departure(id, body);
    assert.deepEqual([refused.code, refused.body.code], [status, code], JSON.stringify(body));
  }
  assert.equal(f.row(id).departedAt, null);
  const waiting = f.bookWithDrinks();
  const early = await departure(waiting, {});
  assert.deepEqual([early.code, early.body.code], [409, 'NOT_ARRIVED']);
});

test('rule 40 — departureDue: arrived, not departed, the end time passed on the server clock; never before, never after the departure or an absence', async () => {
  f.setNow(`${DAY}T06:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal(f.callHourly('getOne', { id }).body.departureDue, false, 'not arrived');
  await f.call('commit', { id, body: {} });
  assert.equal(f.callHourly('getOne', { id }).body.departureDue, false, 'the session is not over');
  f.setNow(`${DAY}T12:00:00Z`);
  const due = f.callHourly('getOne', { id }).body;
  assert.deepEqual([due.departureDue, due.departureSasDone, 'departureSasLock' in due], [true, false, false]);
  const listed = f.callHourly('planningEvents', { query: { from: DAY, to: DAY } }).body.find((b) => b.id === id);
  assert.equal(listed.departureDue, true);
  await departure(id, {});
  const after = f.callHourly('getOne', { id }).body;
  assert.deepEqual([after.departureDue, after.departureSasDone], [false, true]);
});

test('rule 40 — a visit with no arrival is never due; a client absent neither', async () => {
  f.setNow(`${DAY}T12:00:00Z`);
  const absent = f.bookWithDrinks();
  await f.call('noShow', { id: absent });
  assert.equal(f.callHourly('getOne', { id: absent }).body.departureDue, false);
});

test('rules 33, 40 — the reception\'s lock: inside the day window open, `done` once departed, `past` the day after, `future` before; its payload and the planning projection carry it', async () => {
  const id = await arrivedPaid();
  f.setNow(`${DAY}T12:00:00Z`);
  assert.equal(f.callHourly('getOne', { id, user: f.RECEPTION }).body.departureSasLock, null);
  f.setNow(new Date(new Date(`${DAY}T00:00:00+01:00`).getTime() - 3600000).toISOString());
  assert.equal(f.callHourly('getOne', { id, user: f.RECEPTION }).body.departureSasLock, 'future');
  f.setNow(`${NEXT_DAY}T10:00:00Z`);
  assert.equal(f.callHourly('getOne', { id, user: f.RECEPTION }).body.departureSasLock, 'past');
  const refused = await departure(id, {}, f.RECEPTION);
  assert.deepEqual([refused.code, refused.body.code, refused.body.reason], [403, 'SAS_LOCKED', 'past']);
  assert.equal((await departure(id, {})).code, 200, 'the administrator leaves the guest the day after');
  const projected = f.callHourly('planningEvents', { query: { from: DAY, to: DAY }, user: f.RECEPTION }).body.find((b) => b.id === id);
  assert.deepEqual([projected.departureSasDone, projected.departureSasLock, projected.departureDue], [true, 'done', false]);
});

test('rules 33, 40 — the reception cannot reopen a departed visit even on its day (403 SAS_LOCKED, done); the administrator can, the journal line stays one', async () => {
  const id = await arrivedPaid();
  f.setNow(`${DAY}T12:00:00Z`);
  assert.equal((await departure(id, {}, f.RECEPTION)).code, 200);
  const again = await departure(id, {}, f.RECEPTION);
  assert.deepEqual([again.code, again.body.code, again.body.reason], [403, 'SAS_LOCKED', 'done']);
  assert.equal((await departure(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] })).code, 200);
  assert.equal((await fiche(id)).history.filter((h) => h.text === 'Départ enregistré').length, 1);
});

test('rule 40 — the reception reads the departure without any amount of a refund and its payload carries its lock', async () => {
  const id = await arrivedPaid();
  f.setNow(`${DAY}T12:00:00Z`);
  const out = (await read(id, f.RECEPTION)).body.departure;
  assert.equal(out.departure.lock, null);
  assert.ok(!('refundOwedCents' in out.totals));
  assert.deepEqual(out.history, []);
});

test('rule 39 — a client absent has no departure (BOOKING_NO_SHOW)', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('noShow', { id });
  const refused = await departure(id, {});
  assert.deepEqual([refused.code, refused.body.code], [409, 'BOOKING_NO_SHOW']);
});
