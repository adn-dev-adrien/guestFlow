// specs/emails/outside-stay-email-log.md rule 25 and specs/emails/session-confirmation-warm-and-calendar.md rules 8-9 (loop-dec emails-1) — « Renvoyer » of a voucher session confirmation reads the live slot.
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
const told = [];
const raw = [];
const behaviour = { fail: null, disabled: false, template: null };
const ADDRESS = '12 chemin du Lac\n46330 Saint-Cirq-Lapopie';
const liveSession = (id) => {
  const row = offerOfBath.bookings && require('../../../database').prepare('SELECT * FROM resource_bookings WHERE id = ?').get(Number(id));
  return row ? { bookingId: row.id, date: row.date, start: row.startTime, end: row.endTime, people: row.people } : null;
};
const shop = fx.openShop({
  resources: () => ({ ...offerOfBath.offer, sessionOf: liveSession }),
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
const failures = () => told.filter((notice) => notice.title === 'E-mail non envoyé');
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


test('rule 25 — « Renvoyer » of a voucher session confirmation says the slot as the booking stands now, under the same calendar event', async () => {
  const voucher = issueFor({ slug: 'bain-jour' });
  const answer = await api.useService.confirm({
    code: voucher.code, start: `${day(3)}T10:00`, email: 'lea@example.test', phone: '06 12 34 56 78', termsVersionId: 9, visitor: { ip: '10.0.0.9' },
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  await settle();
  const row = db.prepare('SELECT * FROM gift_voucher_uses WHERE voucherId = ?').get(voucher.id);
  const first = raw[raw.length - 1];
  assert.deepEqual([first.invitation('fr').start, first.invitation('fr').end], [row.startTime, row.endTime]);
  db.prepare('UPDATE resource_bookings SET startTime = ?, endTime = ?, people = 3 WHERE id = ?').run('16:00', '17:00', row.bookingId);
  shop.sent.length = 0;
  raw.length = 0;
  await api.useService.resendConfirmation({ mailKey: `gift-voucher-use:${row.id}`, to: 'lea@example.test' });
  const again = raw[0];
  const invitation = again.invitation('fr');
  assert.deepEqual([invitation.uid, invitation.start, invitation.end], [`voucher-use-${row.id}`, '16:00', '17:00']);
  assert.match(shop.sent[0].text, /de 16 h à 17 h|from 4 pm to 5 pm/);
  assert.doesNotMatch(shop.sent[0].text, /de 10 h/);
});
