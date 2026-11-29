// specs/resources/per-person-equipment.md rules 9, 12-17 — a bath voucher is sold for a number of people: priced by the engine, frozen in its contents, printed wherever the contents are
// listed, pre-set and locked on the use page; the equipment never appears in a view an outside customer reads (the voucher fiche and the visit keep their distinct line).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sdk = require('../../sdk');
const campaignRules = require('../campaignRules');
const { contentLines } = require('../contentsText');
const rules = require('../voucherRules');
const use = require('./useFixture');

const ids = fx.seedCatalogue();
const ROBE = 8;
const robe = fx.option({ title: 'Peignoir', price: ROBE, vatClass: 'drinks', sellableExternally: 0 });
fx.db.prepare('UPDATE resources SET equipmentArticleRef = ?, equipmentIncludedExternal = 2, sessionMaxPeople = 8 WHERE id = ?').run(`option:${robe}`, ids.bath);
const offerOfBath = use.bookingOffer();
const shop = fx.openShop({ resources: () => offerOfBath.offer, payments: use.paymentLinks().payments });
const { api } = shop;
const VISITOR = { ip: '10.0.0.9' };
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api)).value);

const DAY = '2026-11-17'; // date-literal-ok: the suite runs on its own clock, never the real today
const parties = {
  recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: '', language: 'fr',
};
const issue = (request) => {
  const out = api.offerService.issueDirect({
    request, parties, outcome: 'paid', paymentMethod: 'cash', actor: 'user:7', admin: true,
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  return { voucher: api.vouchers.find(out.voucherId), code: sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value };
};

test('rules 5, 12 — the price follows the people: 4 people cost the 2 beyond the included ones more than 2, 1 costs the same as 2; out of 1..max is refused', () => {
  const total = (people) => api.offerService.price({ slug: 'bain-jour', people }, { admin: true });
  assert.equal(total(4).totalCents - total(2).totalCents, 2 * ROBE * 100);
  assert.equal(total(1).totalCents, total(2).totalCents);
  assert.equal(api.offerService.price({ slug: 'bain-jour' }, { admin: true }).totalCents, total(2).totalCents, 'an old connector sends none: the price for the included people');
  assert.deepEqual([total(0).code, total(9).code], ['PEOPLE_INVALID', 'PEOPLE_INVALID']);
});

test('rule 13 — the people and their equipment are frozen in the voucher\'s contents, next to the session', () => {
  const { voucher } = issue({ slug: 'bain-jour', people: 5 });
  const contents = rules.contentsOf(voucher);
  assert.equal(contents.people, 5);
  assert.deepEqual(contents.equipment, { articleRef: `option:${robe}`, label: 'Personne supplémentaire', units: 3 });
});

test('rules 27, 32 — the equipment is its own « Personne supplémentaire » line, after the session and before the add-ons, in the price and in the frozen mail lines', () => {
  const answered = api.offerService.price({ slug: 'bain-jour', people: 4 }, { admin: true });
  assert.deepEqual(answered.lines.filter((l) => l.kind === 'equipment').map((l) => [l.label, l.qty, l.detail, l.totalCents]), [['Personne supplémentaire', 2, null, 2 * ROBE * 100]]);
  assert.equal(answered.lines.reduce((sum, l) => sum + l.totalCents, 0), answered.totalCents);
  const { voucher } = issue({ slug: 'bain-jour', people: 4 });
  const frozen = rules.contentsOf(voucher).lines;
  assert.deepEqual(frozen.filter((l) => l.label === 'Personne supplémentaire').map((l) => [l.qty, l.totalCents]), [[2, 2 * ROBE * 100]]);
  assert.doesNotMatch(JSON.stringify(frozen), /Peignoir/);
  assert.equal(frozen.reduce((sum, l) => sum + l.totalCents, 0), voucher.amountCents);
});

test('rule 14 — « pour 4 personnes » is read from one place, the shared contents lines; a voucher with no people says nothing of them (rule 17)', () => {
  const sold = issue({ slug: 'bain-jour', people: 4 }).voucher;
  assert.match(contentLines(sold)[0], /, pour 4 personnes$/);
  assert.doesNotMatch(contentLines(sold).join(' '), /Peignoir/);
  const old = issue({ slug: 'bain-jour' }).voucher;
  assert.doesNotMatch(contentLines(old).join(' '), /personne/);
  assert.match(contentLines(issue({ slug: 'bain-jour', people: 1 }).voucher)[0], /pour 1 personne$/);
});

test('rule 14 — the card of a campaign sells the « pour N personnes » ending of each party the giver may pick: the site writes none of it', async () => {
  const { createCardBack } = require('../cardBack');
  const cardBack = createCardBack({ company: async () => ({}), linkBase: () => 'bon-cadeau', baseContents: api.offerService.baseContents });
  const view = (await api.offerService.offer()).campaigns.find((c) => c.slug === 'bain-jour');
  const back = cardBack.campaign(view, api.campaigns.findBySlug('bain-jour'));
  assert.equal(back.people[1], 'pour 1 personne');
  assert.equal(back.people[4], 'pour 4 personnes');
  assert.equal(Object.keys(back.people).length, view.people.max);
});

test('rules 15, 16 — the use page opens with the voucher\'s people, and any other number is refused (PEOPLE_LOCKED); the covered extra people read as their own line « compris dans le bon » (rule 31)', () => {
  const { code } = issue({ slug: 'bain-jour', people: 4 });
  const opened = api.useService.open({ code, visitor: VISITOR });
  assert.deepEqual([opened.data.people, opened.data.peopleLocked, opened.data.contents[0].peopleText], [4, true, 'pour 4 personnes']);
  const refused = api.useService.quote({
    code, start: `${DAY}T10:00`, people: 5, visitor: VISITOR,
  });
  assert.deepEqual([refused.ok, refused.code], [false, 'PEOPLE_LOCKED']);
  const quoted = api.useService.quote({ code, start: `${DAY}T10:00`, visitor: VISITOR });
  assert.equal(quoted.ok, true, JSON.stringify(quoted));
  assert.equal(quoted.data.dueCents, 0, 'what the voucher holds of the equipment is covered');
  assert.doesNotMatch(JSON.stringify(quoted.data), /Peignoir|equipment/);
  assert.deepEqual(quoted.data.included.filter((l) => l.label === 'Personne supplémentaire').map((l) => [l.qty, l.detail]), [[2, null]]);
  const same = api.useService.quote({
    code, start: `${DAY}T10:00`, people: 4, visitor: VISITOR,
  });
  assert.equal(same.data.included[0].valueCents, quoted.data.included[0].valueCents);
});

test('rule 16 — the booking of a voucher carries the people (locked) and the covered equipment as a line of its sale', async () => {
  const { code } = issue({ slug: 'bain-jour', people: 4 });
  const booked = await api.useService.confirm({
    code,
    start: `${DAY}T10:00`,
    email: 'lea@example.test',
    phone: '0612345678',
    firstName: 'Léa',
    lastName: 'Martin',
    termsVersionId: 9,
    visitor: VISITOR,
  });
  assert.equal(booked.ok, true, JSON.stringify(booked));
  const row = fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(booked.data.bookingId);
  assert.deepEqual([row.people, row.peopleLocked], [4, 1]);
  const lines = fx.db.prepare("SELECT label, quantity, totalCents, fulfilmentRef FROM standalone_sale_lines WHERE fulfilmentRef LIKE '%:equipment'").all();
  assert.deepEqual(lines.map((l) => [l.label, l.quantity, l.totalCents]).slice(-1), [['Personne supplémentaire', 2, 2 * ROBE * 100]]);
});

test('rule 17 — a voucher with no people gives the included equipment and nothing more: more people typed owe their equipment, as their own line apart from the slot supplement (rule 31)', () => {
  const { code } = issue({ slug: 'bain-jour' });
  const opened = api.useService.open({ code, visitor: VISITOR });
  assert.deepEqual([opened.data.people, opened.data.peopleLocked], [null, false]);
  const base = api.useService.quote({ code, start: `${DAY}T12:00`, people: 2, visitor: VISITOR });
  assert.equal(base.data.dueCents, 0);
  const more = api.useService.quote({ code, start: `${DAY}T12:00`, people: 5, visitor: VISITOR });
  assert.equal(more.ok, true, JSON.stringify(more));
  assert.equal(more.data.dueCents, 3 * ROBE * 100);
  assert.equal(more.data.supplement, null);
  assert.deepEqual(more.data.extras.map((e) => [e.label, e.qty, e.cents]), [['Personne supplémentaire', 3, 3 * ROBE * 100]]);
  assert.doesNotMatch(JSON.stringify(more.data), /Peignoir/);
});

test('rule 2 — a resource with no equipment article sells and prices as before, whatever people are sent', () => {
  fx.db.prepare('UPDATE resources SET equipmentArticleRef = NULL WHERE id = ?').run(ids.bath);
  const base = api.offerService.price({ slug: 'bain-jour' }, { admin: true });
  assert.equal(api.offerService.price({ slug: 'bain-jour', people: 6 }, { admin: true }).totalCents, base.totalCents);
  assert.equal(rules.contentsOf(issue({ slug: 'bain-jour', people: 6 }).voucher).people, undefined);
  fx.db.prepare('UPDATE resources SET equipmentArticleRef = ? WHERE id = ?').run(`option:${robe}`, ids.bath);
});
