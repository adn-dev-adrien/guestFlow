// specs/emails/stay-confirmation-calendar-invitation.md rules 9-10 — the notice of a cancelled « Mon bain » session: the stored template `session_cancellation_notice`, the cancel of the use's
// calendar event (same UID, the confirmation's mail key), the session as it stood when its booking was deleted, and « Renvoyer ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const campaignRules = require('../campaignRules');
const use = require('./useFixture');

const DAY_MS = 24 * 60 * 60 * 1000;
const ids = fx.seedCatalogue();
const offerOfBath = use.bookingOffer();
const links = use.paymentLinks();
const raw = [];
const behaviour = { fail: null, disabled: false };
const shop = fx.openShop({
  resources: () => offerOfBath.offer,
  payments: links.payments,
  address: () => '12 chemin du Lac\n46330 Saint-Cirq-Lapopie',
  notify: () => {},
  sendTemplate: async (mail) => {
    if (behaviour.disabled) return { sent: false, skipped: 'disabled' };
    if (behaviour.fail) throw behaviour.fail;
    const invitation = typeof mail.invitation === 'function' ? mail.invitation(mail.lang) : mail.invitation;
    raw.push({ ...renderLikeCore(mail), invitation });
    return { sent: true, lang: mail.lang };
  },
});
const { api, db } = shop;
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api)).value);

const MONDAY = '2026-11-16'; // date-literal-ok: the suite runs on its own clock, never the real today
const day = (n) => new Date(Date.parse(`${MONDAY}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const PARTIES = {
  recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: 'Joyeux anniversaire', email: 'paul@example.test', language: 'fr',
};
const sdk = require('../../sdk');
let nextDay = 3;
const book = async (over = {}) => {
  const out = api.offerService.issueDirect({
    request: { slug: 'bain-jour' }, parties: PARTIES, outcome: 'paid', paymentMethod: 'cash', actor: 'user:7',
  });
  const code = sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value;
  const answer = await api.useService.confirm({
    code, start: `${day(nextDay)}T10:00`, email: 'lea@example.test', phone: '06 12 34 56 78', termsVersionId: 9, visitor: { ip: '10.0.0.9' }, ...over,
  });
  nextDay += 1;
  assert.equal(answer.ok, true, JSON.stringify(answer));
  await new Promise((resolve) => { setImmediate(resolve); });
  raw.length = 0;
  return db.prepare('SELECT * FROM gift_voucher_uses WHERE voucherId = ?').get(out.voucherId);
};

test('rule 9 — the notice leaves in the use\'s language, with the cancel of the use\'s event and the confirmation\'s mail key', async () => {
  const row = await book({ language: 'en' });
  await api.useService.sendCancellation({ mailKey: `gift-voucher-use-cancellation:${row.id}`, to: 'lea@example.test' });
  assert.equal(raw.length, 1);
  const [mail] = raw;
  assert.equal(mail.stableKey, 'session_cancellation_notice');
  assert.equal(mail.lang, 'en');
  assert.match(mail.subject, /is cancelled$/);
  assert.equal(/calendar|agenda/i.test(mail.text), false);
  assert.deepEqual([mail.invitation.uid, mail.invitation.cancel, mail.invitation.confirmationMailKey], [`voucher-use-${row.id}`, true, `gift-voucher-use:${row.id}`]);
  const booked = api.uses.find(row.id);
  assert.deepEqual(
    [mail.record.kind, mail.record.label, mail.record.mailKey, mail.record.saleId],
    ['voucher-use-cancellation', 'Annulation de séance', `gift-voucher-use-cancellation:${row.id}`, booked.saleId],
  );
});

test('rule 10 — the slot handed over by the deletion wins over the one the use recorded', async () => {
  const row = await book();
  await api.useService.sendCancellation({
    mailKey: `gift-voucher-use-cancellation:${row.id}`, to: 'lea@example.test', slot: { date: day(40), startTime: '15:00', endTime: '17:00', people: 2 },
  });
  assert.deepEqual([raw[0].invitation.date, raw[0].invitation.start, raw[0].invitation.end], [day(40), '15:00', '17:00']);
});

test('« Renvoyer » — without a slot, the use as recorded; refused for a missing use, and when the template is off', async () => {
  const row = await book();
  await api.useService.sendCancellation({ mailKey: `gift-voucher-use-cancellation:${row.id}`, to: 'lea@example.test' });
  assert.deepEqual([raw[0].invitation.date, raw[0].invitation.start], [row.date, row.startTime]);
  await assert.rejects(() => api.useService.sendCancellation({ mailKey: 'gift-voucher-use-cancellation:99999', to: 'a@b.test' }), { refused: true });
  behaviour.disabled = true;
  await assert.rejects(() => api.useService.sendCancellation({ mailKey: `gift-voucher-use-cancellation:${row.id}`, to: 'a@b.test' }), { refused: true, message: 'Le modèle de l’e-mail est désactivé.' });
  behaviour.disabled = false;
});

test('rule 10 — a failed send reaches the caller, which keeps the deletion', async () => {
  const row = await book();
  behaviour.fail = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
  await assert.rejects(() => api.useService.sendCancellation({ mailKey: `gift-voucher-use-cancellation:${row.id}`, to: 'lea@example.test' }), /ETIMEDOUT/);
  behaviour.fail = null;
});
