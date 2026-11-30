// specs/resources/per-person-equipment.md §3.H, rules 27-33 — the extra people of a bath voucher are a line of their own, « Personne supplémentaire »: in the price the giver reads, the
// frozen lines of the purchase mail, the payment link of a purchase and of a use (one item per line), the use page (covered « compris dans le bon », owed in the amount to pay) and in English.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sdk = require('../../sdk');
const campaignRules = require('../campaignRules');
const rules = require('../voucherRules');
const { voucherMailFacts } = require('../mailTemplate');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');

// The letter as the customer reads it: the facts of the plugin laid in the shipped template (specs/emails/outside-stay-email-log.md rule 23).
const renderMail = (args) => {
  const facts = voucherMailFacts(args);
  return renderLikeCore({
    stableKey: 'voucher_receipt', lang: args.language, vars: facts.vars, flags: facts.flags,
  });
};
const texts = require('../publicTextsEn');
const use = require('./useFixture');

const LABEL = 'Personne supplémentaire';
const ids = fx.seedCatalogue();
const ROBE = 8;
const robe = fx.option({ title: 'Peignoir', price: ROBE, vatClass: 'drinks', sellableExternally: 0 });
fx.db.prepare('UPDATE resources SET equipmentArticleRef = ?, equipmentIncludedExternal = 2, sessionMaxPeople = 8 WHERE id = ?').run(`option:${robe}`, ids.bath);
const offerOfBath = use.bookingOffer();
const links = use.paymentLinks();
const shop = fx.openShop({ resources: () => offerOfBath.offer, payments: links.payments });
const { api } = shop;
const VISITOR = { ip: '10.0.0.9' };
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids, { periods: ['week', 'weekend'] }), fx.rulesContext(api)).value);

const DAY = '2026-11-17'; // date-literal-ok: the suite runs on its own clock, never the real today
const parties = {
  recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: 'paul@example.test', language: 'fr',
};
const issue = (request) => {
  const out = api.offerService.issueDirect({
    request, parties, outcome: 'paid', paymentMethod: 'cash', actor: 'user:7', admin: true,
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  return { voucher: api.vouchers.find(out.voucherId), code: sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value };
};
const sum = (items) => items.reduce((total, item) => total + item.totalCents, 0);

test('rules 27, 28 — the price lists the extra people right after the session (and its extra time), before the options and the add-ons, with no detail', () => {
  const answered = api.offerService.price({ slug: 'bain-jour', people: 5, period: 'week' }, { admin: true });
  const kinds = answered.lines.map((l) => l.kind);
  assert.equal(kinds.indexOf('equipment'), kinds.indexOf('session') + 1);
  const line = answered.lines.find((l) => l.kind === 'equipment');
  assert.deepEqual([line.label, line.qty, line.detail, line.unitCents, line.totalCents], [LABEL, 3, null, ROBE * 100, 3 * ROBE * 100]);
  assert.equal(sum(answered.lines), answered.totalCents);
  assert.equal(api.offerService.price({ slug: 'bain-jour', people: 2, period: 'week' }, { admin: true }).lines.some((l) => l.kind === 'equipment'), false, 'zero billed units: no line');
});

test('rule 30 — the « Période » prices are the session alone, whatever the people', async () => {
  const view = (await api.offerService.offer()).campaigns.find((c) => c.slug === 'bain-jour');
  const alone = api.offerService.price({ slug: 'bain-jour', people: 2, period: 'week' }, { admin: true }).totalCents;
  assert.equal(view.periods.find((p) => p.period === 'week').priceCents, alone);
});

test('rules 28, 33 — the purchase mail lists the frozen line « Personne supplémentaire », and a voucher frozen before keeps its own lines', () => {
  const { voucher } = issue({ slug: 'bain-jour', people: 4, period: 'week' });
  const mail = renderMail({ voucher, title: 'Bain nordique', plainCode: 'ABCDEFGHJKLM3NPC' });
  assert.match(mail.text, new RegExp(`- 2 × ${LABEL} · `));
  assert.doesNotMatch(mail.text, /Peignoir/);
  const old = { ...voucher, contents: JSON.stringify({ ...rules.contentsOf(voucher), lines: rules.contentsOf(voucher).lines.map((l) => (l.label === LABEL ? { ...l, label: 'Peignoir' } : l)) }) };
  assert.match(renderMail({ voucher: old, title: 'Bain nordique', plainCode: 'ABCDEFGHJKLM3NPC' }).text, /2 × Peignoir/);
});

test('rule 29 — the purchase\'s payment link carries one item per line summing to the order\'s total', async () => {
  const placed = api.offerService.createOrder({ request: { slug: 'bain-jour', people: 4, period: 'week' }, parties, source: 'site' });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  const started = await api.offerService.startPayment(placed.order.id, { returnUrl: null });
  assert.equal(started.ok, true, JSON.stringify(started));
  const { sale } = links.minted.at(-1);
  assert.deepEqual(sale.items.filter((i) => i.title === LABEL).map((i) => [i.quantity, i.totalCents]), [[2, 2 * ROBE * 100]]);
  assert.equal(sum(sale.items), sale.amountCents);
  assert.ok(sale.items.length >= 2, 'the session and the extra people are two items');
});

test('rule 31 — use page: a voucher with its people shows the covered extra people « compris dans le bon » (value apart from the session), nothing in the amount to pay', () => {
  const { code } = issue({ slug: 'bain-jour', people: 4, period: 'week' });
  const quoted = api.useService.quote({ code, start: `${DAY}T10:00`, visitor: VISITOR });
  assert.equal(quoted.ok, true, JSON.stringify(quoted));
  assert.deepEqual(quoted.data.included.map((l) => l.label).filter((label) => label === LABEL), [LABEL]);
  const covered = quoted.data.included.find((l) => l.label === LABEL);
  assert.deepEqual([covered.qty, covered.detail, covered.valueCents], [2, null, 2 * ROBE * 100]);
  assert.deepEqual([quoted.data.dueCents, quoted.data.supplement, quoted.data.extras], [0, null, []]);
});

test('rules 29, 31 — use page: the extra people a voucher without people leaves owed are their own line of the amount to pay, apart from the slot supplement; the link carries it as an item', async () => {
  const { code } = issue({ slug: 'bain-jour', period: 'week' });
  const quoted = api.useService.quote({ code, start: `${DAY}T12:00`, people: 5, visitor: VISITOR });
  assert.equal(quoted.ok, true, JSON.stringify(quoted));
  assert.equal(quoted.data.included.some((l) => l.label === LABEL), false);
  assert.deepEqual(quoted.data.extras.map((e) => [e.label, e.qty, e.detail, e.cents]), [[LABEL, 3, null, 3 * ROBE * 100]]);
  assert.equal(quoted.data.dueCents, 3 * ROBE * 100);
  const answer = await api.useService.confirm({
    code, start: `${DAY}T12:00`, people: 5, email: 'lea@example.test', phone: '0612345678', firstName: 'Léa', lastName: 'Martin', termsVersionId: 9, visitor: VISITOR,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const { sale } = links.minted.at(-1);
  assert.deepEqual(sale.items.map((i) => [i.title, i.quantity, i.totalCents]), [[LABEL, 3, 3 * ROBE * 100]]);
  assert.equal(sum(sale.items), sale.amountCents);
});

test('rule 27 — in English the line is the sentence « Extra person », never the article\'s translated name', () => {
  const answered = api.offerService.price({ slug: 'bain-jour', people: 4, period: 'week' }, { admin: true });
  const en = texts.localize({ lines: answered.lines }, 'en', { names: { optionTitle: () => 'Bathrobe', resourceName: (id, fr) => fr } });
  assert.deepEqual(en.lines.filter((l) => l.kind === 'equipment').map((l) => l.label), ['Extra person']);
});

test('rule 34 — the card back and the voucher PDF do not change: the contents lines say « pour 4 personnes » and never name the extra people or a price', () => {
  const { contentLines } = require('../contentsText');
  const lines = contentLines(issue({ slug: 'bain-jour', people: 4, period: 'week' }).voucher);
  assert.match(lines[0], /pour 4 personnes$/);
  assert.doesNotMatch(lines.join(' '), /Personne supplémentaire|Peignoir|€/);
});

test('rule 27 — in English the use page says « Extra person » for the covered and the owed extra people, never the article\'s translated name', () => {
  const names = { names: { optionTitle: () => 'Bathrobe', resourceName: (id, fr) => fr } };
  const held = issue({ slug: 'bain-jour', people: 4, period: 'week' });
  const covered = api.useService.quote({ code: held.code, start: `${DAY}T10:00`, visitor: VISITOR });
  assert.equal(covered.ok, true, JSON.stringify(covered));
  assert.deepEqual(texts.localize(covered.data, 'en', names).included.filter((l) => l.kind === 'equipment').map((l) => l.label), ['Extra person']);
  const old = issue({ slug: 'bain-jour', period: 'week' });
  const owed = api.useService.quote({ code: old.code, start: `${DAY}T15:00`, people: 5, visitor: VISITOR });
  assert.equal(owed.ok, true, JSON.stringify(owed));
  assert.deepEqual(texts.localize(owed.data, 'en', names).extras.map((l) => l.label), ['Extra person']);
});
