// specs/emails/outside-stay-email-log.md rules 2, 9-10, 12-14, 19-20 (B, C, D, E) — the mails of the gift vouchers: « Mon bain » confirmation (recorded, in the page's language, told when it fails),
// the receipt (recorded, the retry window closed once, a template switched off retried never), the operator's resend (refused for a voucher no longer usable) and the payment link (recorded,
// refused in English with no English side, sent again by its owner).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const { DEFAULT_TEMPLATES } = require('../../../utils/defaultEmailTemplatesRegistry');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const campaignRules = require('../campaignRules');
const use = require('./useFixture');

const DAY_MS = 24 * 60 * 60 * 1000;
const ids = fx.seedCatalogue();
const offerOfBath = use.bookingOffer();
const links = use.paymentLinks();
const told = [];
const raw = [];
const behaviour = { fail: null, disabled: false, template: null };
const ADDRESS = '12 chemin du Lac\n46330 Saint-Cirq-Lapopie';
const shop = fx.openShop({
  resources: () => offerOfBath.offer,
  payments: links.payments,
  address: () => ADDRESS,
  notify: (notice) => told.push(notice),
  sendTemplate: async (mail) => {
    raw.push(mail);
    if (behaviour.disabled) return { sent: false, skipped: 'disabled' };
    if (behaviour.fail) throw behaviour.fail;
    const rendered = renderLikeCore(mail, { template: behaviour.template });
    const noEnglish = behaviour.template && !String(behaviour.template.bodyEn || '').trim();
    if (noEnglish && mail.lang === 'en' && mail.onEnglishMissing === 'refuse') throw Object.assign(new Error('ENGLISH_VERSION_MISSING'), { code: 'ENGLISH_VERSION_MISSING' });
    shop.sent.push(rendered);
    return { sent: true, lang: rendered.lang };
  },
});
const { api, db, clock } = shop;
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api)).value);

const MONDAY = '2026-11-16'; // date-literal-ok: the suite runs on its own clock, never the real today
const day = (n) => new Date(Date.parse(`${MONDAY}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const PARTIES = {
  recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: 'Joyeux anniversaire', email: 'paul@example.test', language: 'fr',
};
const sdk = require('../../sdk');
const issueFor = (request) => {
  const out = api.offerService.issueDirect({
    request, parties: PARTIES, outcome: 'paid', paymentMethod: 'cash', actor: 'user:7',
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  return { id: out.voucherId, code: sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value };
};
const confirm = (voucher, over = {}) => api.useService.confirm({
  code: voucher.code, start: `${day(3)}T10:00`, email: 'lea@example.test', phone: '06 12 34 56 78', termsVersionId: 9, visitor: { ip: '10.0.0.9' }, ...over,
});
const failures = () => told.filter((notice) => notice.title === 'Mail non envoyé');
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const reset = () => {
  shop.sent.length = 0; raw.length = 0; told.length = 0; behaviour.fail = null; behaviour.disabled = false; behaviour.template = null;
};
let nextDay = 3;
const book = async (over = {}) => {
  const voucher = issueFor({ slug: 'bain-jour' });
  const answer = await confirm(voucher, { start: `${day(nextDay)}T10:00`, ...over });
  nextDay += 1;
  assert.equal(answer.ok, true, JSON.stringify(answer));
  await settle();
  return { voucher, use: db.prepare('SELECT * FROM gift_voucher_uses WHERE voucherId = ?').get(voucher.id) };
};

// ── B — « Mon bain » ──

test('rule 19 — the language of the page is stored on the use and the confirmation leaves in it; the controller states it', async () => {
  reset();
  const { use: en } = await book({ language: 'en' });
  assert.equal(en.language, 'en');
  const [mail] = shop.sent;
  assert.equal(mail.lang, 'en');
  assert.match(mail.subject, /^Your session on \d{1,2} \w+ \d{4} is booked$/);
  assert.match(mail.text, /Your session is booked: Bain nordique \(/);
  assert.match(mail.text, /On \w+ \d{1,2} \w+ 2026, from 10:00 to 12:00\./);
  assert.match(mail.text, /Paid with gift voucher no\. BC-/);
  assert.match(mail.text, /Nothing else to pay\./);
  assert.match(mail.text, /Address: 12 chemin du Lac, 46330 Saint-Cirq-Lapopie/);
  reset();
  const { use: fr } = await book();
  assert.equal(fr.language, 'fr');
  assert.match(shop.sent[0].subject, /^Votre séance du \d{2}\/\d{2}\/\d{4} est réservée$/);
  assert.equal(db.prepare('SELECT language FROM gift_voucher_uses WHERE id = ?').get(fr.id).language, 'fr');
});

test('rule 2 — « Mon bain » is recorded through the core with its sale, its fiche and who it is for', async () => {
  reset();
  const { use: row } = await book();
  const { record } = shop.sent[0];
  const booked = api.uses.find(row.id);
  assert.deepEqual(
    [record.kind, record.label, record.mailKey, record.saleId, record.ficheUrl, record.clientLabel],
    ['voucher-use', 'Confirmation Mon bain', `gift-voucher-use:${row.id}`, booked.saleId, `/passages/${booked.bookingId}`, row.name],
  );
  assert.match(record.placeLabel, /^Passage du \d{2}\/\d{2}\/\d{4}$/);
  assert.equal(raw[0].stableKey, 'voucher_use_confirmation');
});

test('rule 19 — an English side left empty sends the French', async () => {
  reset();
  const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === 'voucher_use_confirmation');
  behaviour.template = { ...shipped, subjectEn: '', bodyEn: '' };
  await book({ language: 'en' });
  assert.equal(shop.sent[0].lang, 'fr');
  assert.match(shop.sent[0].subject, /^Votre séance du/);
});

test('rule 13 — a confirmation that cannot leave tells the operator at once; a template switched off warns nobody', async () => {
  reset();
  behaviour.fail = new Error('SMTP down');
  await book();
  assert.equal(told.length, 1);
  assert.deepEqual([told[0].channel, told[0].title, told[0].url], ['online-sales', 'Mail non envoyé', '/emails/historique?status=failed']);
  assert.match(told[0].body, /^Confirmation Mon bain pour .+, \d{2}\/\d{2}\/\d{4} — à renvoyer depuis l’historique des emails\.$/);
  reset();
  behaviour.disabled = true;
  await book();
  assert.deepEqual([shop.sent.length, told.length], [0, 0]);
});

test('rules 9-10 — « Renvoyer » sends the confirmation again in the use\'s language, and refuses what no longer exists or is switched off', async () => {
  reset();
  const { use: row } = await book({ language: 'en' });
  shop.sent.length = 0;
  await api.useService.resendConfirmation({ mailKey: `gift-voucher-use:${row.id}`, to: 'autre@example.test' });
  assert.deepEqual([shop.sent[0].to, shop.sent[0].lang], ['autre@example.test', 'en']);
  await assert.rejects(api.useService.resendConfirmation({ mailKey: 'gift-voucher-use:99999', to: 'x@example.test' }), { refused: true, message: 'La réservation n’existe plus.' });
  behaviour.disabled = true;
  await assert.rejects(api.useService.resendConfirmation({ mailKey: `gift-voucher-use:${row.id}`, to: 'x@example.test' }), { refused: true, message: 'Le modèle de l’e-mail est désactivé.' });
  behaviour.disabled = false;
  behaviour.fail = new Error('SMTP down');
  await assert.rejects(api.useService.resendConfirmation({ mailKey: `gift-voucher-use:${row.id}`, to: 'x@example.test' }), (e) => e.refused !== true);
});

// ── C and D — the receipt ──

async function sold(over = {}) {
  const created = api.offerService.createOrder({
    request: { slug: 'bain-jour' }, parties: { ...PARTIES, ...over }, source: 'site', createdBy: 'public',
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  const started = await api.offerService.startPayment(created.order.id);
  assert.equal(started.ok, true);
  const outcome = api.orderPaid({ ref: String(created.order.id), linkId: links.minted.length, amountCents: started.totalCents });
  assert.equal(outcome.effect, 'voucher-issued', JSON.stringify(outcome));
  await api.receipt.idle();
  return api.vouchers.findByOrderId(created.order.id);
}

test('rule 2 — the receipt is recorded through the core with its voucher, its fiche and its number', async () => {
  reset();
  const voucher = await sold();
  const [mail] = shop.sent;
  assert.equal(raw[0].stableKey, 'voucher_receipt');
  assert.deepEqual(
    [mail.record.kind, mail.record.label, mail.record.mailKey, mail.record.ficheUrl, mail.record.clientLabel, mail.record.placeLabel],
    ['voucher-receipt', 'Bon cadeau', `gift-voucher:${voucher.id}`, `/bons-cadeaux?bon=${voucher.id}`, 'Paul', `Bon n° ${voucher.number}`],
  );
  assert.equal(mail.attachments[0].filename, `${voucher.number}.pdf`);
});

test('rule 13 — a receipt that never left tells the operator once, when the three days of retry are over — not at each attempt', async () => {
  reset();
  behaviour.fail = new Error('SMTP down');
  const voucher = await sold();
  assert.equal(api.vouchers.find(voucher.id).mailError, 'SMTP down');
  assert.equal(failures().length, 0, 'the first failure tells nothing: a retry follows');
  clock.at = new Date(clock.at.getTime() + DAY_MS);
  await api.retryReceipts();
  assert.equal(failures().length, 0, 'a failed retry tells nothing either');
  clock.at = new Date(clock.at.getTime() + 2 * DAY_MS + 2 * 60 * 1000);
  await api.retryReceipts();
  assert.equal(failures().length, 1);
  assert.deepEqual([failures()[0].channel, failures()[0].title, failures()[0].url], ['online-sales', 'Mail non envoyé', '/emails/historique?status=failed']);
  assert.match(failures()[0].body, /^Bon cadeau pour Paul, \d{2}\/\d{2}\/\d{4} — à renvoyer depuis l’historique des emails\.$/);
  await api.retryReceipts();
  assert.equal(failures().length, 1, 'told once');
});

test('rule 20 — a receipt template switched off is never retried and never reported as failed', async () => {
  reset();
  behaviour.disabled = true;
  const voucher = await sold();
  const row = api.vouchers.find(voucher.id);
  assert.deepEqual([row.mailSentAt, row.mailError], [null, null]);
  assert.ok(row.mailGaveUpAt);
  clock.at = new Date(clock.at.getTime() + 4 * DAY_MS);
  assert.equal(await api.retryReceipts(), 0);
  assert.equal(failures().length, 0);
  assert.equal(api.movements.list(voucher.id).filter((m) => m.kind === 'mail').length, 0);
});

test('rules 9-10 — « Renvoyer » sends the receipt again to the address of the row, writes the « Mail envoyé » movement, and is refused for a voucher no longer usable or a template switched off', async () => {
  reset();
  const voucher = await sold();
  shop.sent.length = 0;
  await api.resend.receipt({ mailKey: `gift-voucher:${voucher.id}`, to: 'autre@example.test' });
  assert.equal(shop.sent[0].to, 'autre@example.test');
  assert.ok(api.movements.list(voucher.id).filter((m) => m.kind === 'mail').some((m) => m.note === 'Renvoyé à autre@example.test'));
  behaviour.disabled = true;
  await assert.rejects(api.resend.receipt({ mailKey: `gift-voucher:${voucher.id}`, to: 'x@example.test' }), { refused: true, message: 'Le modèle de l’e-mail est désactivé.' });
  behaviour.disabled = false;
  await assert.rejects(api.resend.receipt({ mailKey: 'gift-voucher:99999', to: 'x@example.test' }), { refused: true, message: 'Le bon n’existe plus.' });
  db.prepare("UPDATE gift_vouchers SET cancelledAt = datetime('now') WHERE id = ?").run(voucher.id);
  await assert.rejects(api.resend.receipt({ mailKey: `gift-voucher:${voucher.id}`, to: 'x@example.test' }), (e) => e.refused === true && /annulé|plus utilisable/.test(e.message));
});

// ── E — the payment link ──

const sendLink = async (server, over = {}) => server.call('POST', '/api/gift-vouchers', {
  slug: 'bain-jour', outcome: 'link', senderName: 'Paul', recipientFirstName: 'Marie', recipientLastName: 'Durand', email: 'paul@example.test', ...over,
});

test('rules 2, 19 — the payment link is recorded through the core, in the buyer\'s language; an English buyer with no English side is refused, never mailed in French; a template off refuses the click', async () => {
  const server = await fx.serve(api);
  try {
    reset();
    const done = await sendLink(server);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    const [mail] = shop.sent;
    assert.equal(raw[0].stableKey, 'voucher_payment_link');
    assert.equal(raw[0].onEnglishMissing, 'refuse');
    assert.deepEqual(
      [mail.record.kind, mail.record.label, mail.record.mailKey, mail.record.placeLabel, mail.record.clientLabel],
      ['voucher-link', 'Lien de paiement du bon', `gift-voucher-link:${done.body.orderId}`, 'Commande de bon', 'Paul'],
    );
    assert.match(mail.text, /valable une heure/);

    reset();
    const english = await sendLink(server, { language: 'en' });
    assert.equal(english.status, 201);
    assert.equal(shop.sent[0].lang, 'en');
    assert.match(shop.sent[0].subject, /payment link/);

    reset();
    behaviour.template = { ...DEFAULT_TEMPLATES.find((t) => t.stableKey === 'voucher_payment_link'), subjectEn: '', bodyEn: '' };
    const refused = await sendLink(server, { language: 'en' });
    assert.deepEqual([refused.status, refused.body.code], [409, 'ENGLISH_VERSION_MISSING']);
    assert.equal(shop.sent.length, 0);

    reset();
    behaviour.disabled = true;
    const off = await sendLink(server);
    assert.deepEqual([off.status, off.body.code, off.body.error], [409, 'TEMPLATE_DISABLED', 'Le modèle de l’e-mail est désactivé.']);

    reset();
    behaviour.fail = new Error('SMTP down');
    assert.deepEqual([(await sendLink(server)).status], [502]);
    assert.equal(failures().length, 0, 'rule 14 — the error is shown on the click, no notification');
  } finally {
    await server.close();
  }
});

test('rules 9-10 — the payment link is sent again with the order as it stands, and refused once the voucher is paid or the order is gone', async () => {
  const server = await fx.serve(api);
  try {
    reset();
    const done = await sendLink(server, { language: 'en' });
    const orderId = done.body.orderId;
    shop.sent.length = 0;
    await api.resend.link({ mailKey: `gift-voucher-link:${orderId}`, to: 'paul@example.test' });
    assert.equal(shop.sent.length, 1);
    assert.deepEqual([shop.sent[0].lang, shop.sent[0].record.mailKey], ['en', `gift-voucher-link:${orderId}`]);
    await assert.rejects(api.resend.link({ mailKey: 'gift-voucher-link:99999', to: 'x@example.test' }), { refused: true, message: 'La commande n’existe plus.' });
    const order = db.prepare('SELECT * FROM gift_voucher_orders WHERE id = ?').get(orderId);
    api.orderPaid({ ref: String(orderId), linkId: links.minted.length, amountCents: order.amountCents });
    await api.receipt.idle();
    await assert.rejects(api.resend.link({ mailKey: `gift-voucher-link:${orderId}`, to: 'paul@example.test' }), { refused: true, message: 'Le bon est déjà payé.' });
  } finally {
    await server.close();
  }
});

// ── review fixes ──

const withoutEnglish = (key) => ({ ...DEFAULT_TEMPLATES.find((t) => t.stableKey === key), subjectEn: '', bodyEn: '' });

test('rule 19 — an English order whose template has no English side leaves entirely in French, facts included (« Mon bain » and the receipt)', async () => {
  reset();
  behaviour.template = withoutEnglish('voucher_use_confirmation');
  await book({ language: 'en' });
  const [useMail] = shop.sent;
  assert.equal(useMail.lang, 'fr');
  assert.equal(useMail.text, renderLikeCore({ ...raw[0], lang: 'fr' }, { template: behaviour.template }).text, 'the body is the French render of the same order');
  assert.doesNotMatch(useMail.text, /\b(people|person|hour|hours)\b/);

  reset();
  behaviour.template = withoutEnglish('voucher_receipt');
  await sold({ language: 'en' });
  const [receiptMail] = shop.sent;
  assert.equal(receiptMail.lang, 'fr');
  assert.equal(receiptMail.text, renderLikeCore({ ...raw[0], lang: 'fr' }, { template: behaviour.template }).text);
  assert.doesNotMatch(receiptMail.text, /\b(Valid until|Here is|Recap)\b/);
});

test('rule 14 — a failed click of the operator on a voucher that had left keeps « Mail envoyé » (mailSentAt): the retry job and the notice never wake, only the failure is noted', async () => {
  reset();
  const voucher = await sold();
  assert.ok(api.vouchers.find(voucher.id).mailSentAt);
  behaviour.fail = new Error('SMTP down');
  await assert.rejects(api.resend.receipt({ mailKey: `gift-voucher:${voucher.id}`, to: 'autre@example.test' }), (e) => e.code === 'MAIL_FAILED');
  const row = api.vouchers.find(voucher.id);
  assert.ok(row.mailSentAt, 'the receipt had left: it still has');
  assert.equal(row.mailError, 'SMTP down');
  clock.at = new Date(clock.at.getTime() + 4 * DAY_MS);
  assert.equal(await api.retryReceipts(), 0);
  assert.equal(failures().length, 0, 'the voucher is not told as a receipt that never left');
  assert.equal(api.vouchers.find(voucher.id).mailGaveUpAt, null);
  behaviour.fail = null;
  await api.resend.receipt({ mailKey: `gift-voucher:${voucher.id}`, to: 'autre@example.test' });
  assert.equal(api.vouchers.find(voucher.id).mailError, null, 'a click that succeeds clears the flag');
});

test('rule 4 — only the automatic receipt is recorded as automatic: an operator\'s resend never is', async () => {
  reset();
  const voucher = await sold();
  assert.equal(raw[0].record.automatic, true);
  raw.length = 0;
  await api.resend.receipt({ mailKey: `gift-voucher:${voucher.id}`, to: 'autre@example.test' });
  assert.equal(raw[0].record.automatic, false);
});

test('rule 10 — « Renvoyer » of « Mon bain » is refused once the passage is cancelled', async () => {
  reset();
  const { use: row } = await book();
  shop.sent.length = 0;
  await api.useService.resendConfirmation({ mailKey: `gift-voucher-use:${row.id}`, to: 'x@example.test' });
  assert.equal(shop.sent.length, 1);
  db.prepare("UPDATE standalone_sales SET cancelledAt = datetime('now') WHERE id = ?").run(row.saleId);
  await assert.rejects(api.useService.resendConfirmation({ mailKey: `gift-voucher-use:${row.id}`, to: 'x@example.test' }), { refused: true, message: 'La séance est annulée.' });
  assert.equal(shop.sent.length, 1);
});

test('rule 12 — the migration closes only the receipts whose three days of retry are over: the others keep being retried', () => {
  const Database = require('better-sqlite3');
  const { MIGRATIONS } = require('../migrations');
  const old = new Database(':memory:');
  old.exec('CREATE TABLE gift_vouchers (id INTEGER PRIMARY KEY, issuedAt TEXT NOT NULL, mailSentAt TEXT)');
  const ago = (days) => new Date(Date.now() - days * DAY_MS).toISOString();
  const insert = old.prepare('INSERT INTO gift_vouchers (id, issuedAt, mailSentAt) VALUES (?, ?, ?)');
  insert.run(1, ago(10), null);
  insert.run(2, ago(1), null);
  insert.run(3, ago(10), ago(9));
  MIGRATIONS.find((m) => m.name === 'gift_vouchers_mail_gave_up_v7').up(old);
  const closed = Object.fromEntries(old.prepare('SELECT id, mailGaveUpAt FROM gift_vouchers').all().map((r) => [r.id, Boolean(r.mailGaveUpAt)]));
  assert.deepEqual(closed, { 1: true, 2: false, 3: false });
});
