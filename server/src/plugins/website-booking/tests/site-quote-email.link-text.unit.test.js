require('./isolatedDb');
// specs/emails/site-quote-email.md rules 14f, 14g (loop r3, RL3-6 / RL3-17) — a link is minted only when the text that leaves
// carries it, and counts as the request sent only then; the amount the link charges is written beside it, since the recap's
// total leaves the tourist tax out where the link may not.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

const withoutPlaceholder = (work) => {
  const original = f.db.prepare("SELECT body, bodyEn FROM email_templates WHERE stableKey = 'site_quote'").get();
  const strip = (text) => text.replace(/\{\{paymentLink\}\}/g, '');
  f.db.prepare("UPDATE email_templates SET body = ?, bodyEn = ? WHERE stableKey = 'site_quote'").run(strip(original.body), strip(original.bodyEn));
  const restore = () => f.db.prepare("UPDATE email_templates SET body = ?, bodyEn = ? WHERE stableKey = 'site_quote'").run(original.body, original.bodyEn);
  return Promise.resolve(work()).finally(restore);
};
const links = (id) => f.db.prepare('SELECT COUNT(*) AS n FROM payment_links WHERE reservationId = ?').get(id).n;

test('rule 14f: auto, a template without {{paymentLink}} → no link row, the request is not counted as sent', async () => {
  f.resetPending();
  f.setMode('auto');
  const { id } = f.siteDevis('lt-auto');
  const provider = f.fakeProvider();
  const { deps, sent } = f.senderDeps();
  await withoutPlaceholder(() => f.withProvider(provider, () => f.flush(deps, f.afterWindow())));
  assert.equal(sent.length, 1);
  assert.equal(provider.calls.length, 0);
  assert.equal(links(id), 0);
});

test('rule 14f: manual, no override, a template without {{paymentLink}} → nothing minted', async () => {
  f.resetPending();
  f.setMode('manual');
  const { id } = f.siteDevis('lt-manual');
  const { deps } = f.senderDeps();
  const { controller, mails } = f.manualController(deps);
  const provider = f.fakeProvider();
  const out = f.res();
  await withoutPlaceholder(() => f.withProvider(provider, () => controller.send({ body: { reservationId: id, templateId: f.templateId() }, query: {} }, out)));
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.equal(mails.length, 1);
  assert.equal(provider.calls.length, 0);
  assert.equal(links(id), 0);
});

test('rule 14g: the amount of the link is written beside it, in the preview placeholder and in the mail', async () => {
  f.resetPending();
  f.setMode('manual');
  const { id } = f.siteDevis('lt-amount', { deposit: 0 });
  const { deps } = f.senderDeps();
  const { controller, mails } = f.manualController(deps);
  const provider = f.fakeProvider();
  const preview = f.res();
  await f.withProvider(provider, async () => controller.preview({ query: { reservationId: String(id), templateId: String(f.templateId()) } }, preview));
  const expected = (amountCents) => new RegExp(`réglez votre séjour en ligne \\(${String(amountCents / 100).replace('.', ',')}\\s€\\)`);
  const out = f.res();
  await f.withProvider(provider, () => controller.send({ body: { reservationId: id, templateId: f.templateId() }, query: {} }, out));
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.equal(provider.calls.length, 1);
  assert.match(mails[0].text, expected(provider.calls[0]));
  assert.match(preview.body.body, /réglez votre séjour en ligne \(\d+(,\d+)? €\)/);
  const shown = /en ligne \(([\d, ]+) €\)/.exec(preview.body.body)[1].replace(/\s| /g, '').replace(',', '.');
  assert.equal(Math.round(Number(shown) * 100), provider.calls[0], 'the preview states what the link will charge');
});
