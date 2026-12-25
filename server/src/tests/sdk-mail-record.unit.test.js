// specs/emails/outside-stay-email-log.md rules 2, 10, 17, 19, 20 and specs/plugins/plugins-phase-1-sdk.md rule 61 — `ctx.mail` (SDK 2.51.0): `send` records only when asked, `sendTemplate` renders the plugin's stored template and records,
// a template switched off sends and records nothing, and `onResend` registers who sends a kind again.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { createContext } = require('../plugins/sdk/createContext');
const registry = require('../plugins/sdk/registry');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const shipped = (key) => ({ ...DEFAULT_TEMPLATES.find((t) => t.stableKey === key), id: 5, enabled: 1 });

function harness(template = shipped('session_booking_confirmation'), { fails = null } = {}) {
  const sentMessages = [];
  const recorded = [];
  const ctx = createContext('hourly-resources', {
    mailService: () => ({
      async send(message) {
        if (fails) throw fails;
        sentMessages.push(message);
        return { messageId: 'm1' };
      },
    }),
    houseSettings: () => ({ companyName: 'Solio' }),
    mailLog: () => ({ record: (entry) => { recorded.push(entry); return entry; } }),
    templates: () => ({ findByStableKey: (key) => (key === template.stableKey ? template : undefined) }),
  });
  return {
    ctx, sentMessages, recorded, template,
  };
}

const mail = { to: 'marie@example.test', subject: 'Sujet', text: 'Bonjour' };
const facts = {
  resourceName: 'Bain nordique', resourceNameLower: 'bain nordique', clientFirstName: 'Marie', sessionDayLabel: 'samedi 12 décembre', sessionDateLong: 'samedi 12 décembre 2026', sessionStartLabel: '18 h', sessionEndLabel: '20 h',
  sessionPeople: '2 personnes', sessionPaid: '80,00 €', companyName: 'Solio',
};

test('the SDK ships these entry points as a MINOR', () => {
  assert.ok(Number(SDK_VERSION.split('.')[1]) >= 58, `the mail record shipped in 2.58.0; the SDK is ${SDK_VERSION}`);
  const { ctx } = harness();
  assert.deepEqual(Object.keys(ctx.mail).sort(), ['autoSends', 'onResend', 'send', 'sendTemplate', 'sentCount']);
});

test('rule 2 — `send` without `record` writes nothing, with it the core writes a sent row; a failure is written, then thrown as before', async () => {
  const quiet = harness();
  await quiet.ctx.mail.send(mail);
  assert.deepEqual(quiet.recorded, []);

  const loud = harness();
  const record = { kind: 'voucher-link', label: 'Lien', mailKey: 'gift-voucher-link:9' };
  await loud.ctx.mail.send({ ...mail, record });
  assert.equal(loud.recorded.length, 1);
  assert.deepEqual([loud.recorded[0].status, loud.recorded[0].to, loud.recorded[0].subject, loud.recorded[0].kind, loud.recorded[0].ownerPluginId], ['sent', 'marie@example.test', 'Sujet', 'voucher-link', 'hourly-resources']);

  const down = harness(undefined, { fails: Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
  await assert.rejects(down.ctx.mail.send({ ...mail, record }), /ETIMEDOUT/);
  assert.deepEqual([down.recorded[0].status, down.recorded[0].errorMessage], ['failed', 'connect ETIMEDOUT']);

  const unset = harness(undefined, { fails: Object.assign(new Error('x'), { code: 'EMAIL_NOT_CONFIGURED' }) });
  await assert.rejects(unset.ctx.mail.send({ ...mail, record }), { code: 'EMAIL_NOT_CONFIGURED' });
  assert.equal(unset.recorded[0].errorMessage, 'EMAIL_NOT_CONFIGURED');
});

test('rule 17 — `sendTemplate` renders the stored template with the facts of the plugin, dresses the letter and records the template it used', async () => {
  const { ctx, sentMessages, recorded } = harness();
  const out = await ctx.mail.sendTemplate({
    stableKey: 'session_booking_confirmation', to: 'marie@example.test', vars: facts, flags: { hasCompanyAddress: false, hasClientFirstName: true, hasSessionPaid: true, bringsTowel: true }, record: { kind: 'session-booking', label: 'Confirmation de séance', mailKey: 'session-booking:a' },
  });
  assert.equal(out.sent, true);
  assert.equal(sentMessages[0].subject, 'Votre bain nordique du samedi 12 décembre');
  assert.match(sentMessages[0].text, /^Bonjour Marie,\n\nMerci pour votre réservation\. Votre séance est réservée \(bain nordique\) : nous vous attendons le samedi 12 décembre, de 18 h à 20 h\./);
  assert.match(sentMessages[0].text, /- Réglé en ligne : 80,00 €/);
  assert.ok(sentMessages[0].html, 'a letter: the HTML is derived from the text');
  assert.deepEqual([recorded[0].templateId, recorded[0].status, recorded[0].text === sentMessages[0].text], [5, 'sent', true]);
});

test('rule 17 — a plugin sends only its own templates, and a template that does not exist is refused', async () => {
  const { ctx } = harness();
  await assert.rejects(ctx.mail.sendTemplate({ stableKey: 'voucher_receipt', to: 'a@b.test' }), /not a template of this plugin/);
  await assert.rejects(ctx.mail.sendTemplate({ stableKey: 'deposit_request', to: 'a@b.test' }), /not a template of this plugin/);
  const other = createContext('hourly-resources', { templates: () => ({ findByStableKey: () => undefined }) });
  await assert.rejects(other.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test' }), /no stored template/);
});

test('rule 20 — a template switched off is not sent and nothing is recorded', async () => {
  const { ctx, sentMessages, recorded } = harness({ ...shipped('session_booking_confirmation'), enabled: 0 });
  const out = await ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', vars: facts, record: { kind: 'k', label: 'l', mailKey: 'm' } });
  assert.deepEqual(out, { sent: false, skipped: 'disabled' });
  assert.deepEqual([sentMessages.length, recorded.length], [0, 0]);
});

test('rule 19 — an English side left empty sends the French rather than nothing, unless the caller refuses', async () => {
  const noEnglish = { ...shipped('session_booking_confirmation'), subjectEn: '', bodyEn: '' };
  const { ctx, sentMessages } = harness(noEnglish);
  const out = await ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', lang: 'en', vars: facts });
  assert.equal(out.lang, 'fr');
  assert.match(sentMessages[0].subject, /^Votre bain nordique du/);
  await assert.rejects(ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', lang: 'en', vars: facts, onEnglishMissing: 'refuse' }), { code: 'ENGLISH_VERSION_MISSING' });
  assert.equal(sentMessages.length, 1);
});

test('rule 19 — an English page gets the English side', async () => {
  const { ctx, sentMessages } = harness();
  await ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', lang: 'en', vars: { ...facts, resourceNameLower: 'nordic bath', sessionDayLabel: 'Saturday 12 December', sessionStartLabel: '6 pm', sessionEndLabel: '8 pm', sessionPeople: '2 people' } });
  assert.equal(sentMessages[0].subject, 'Your nordic bath on Saturday 12 December');
  assert.match(sentMessages[0].text, /from 6 pm to 8 pm\./);
  assert.match(sentMessages[0].text, /- Guests: 2 people/);
});

test('rule 10 — `onResend` registers the handler of a kind on the plugin\'s record', async () => {
  const { ctx } = harness();
  const handler = async () => {};
  ctx.mail.onResend('session-booking', handler);
  assert.equal(registry.ensure('hourly-resources').resendHandlers.get('session-booking'), handler);
  assert.throws(() => ctx.mail.onResend('', handler), /needs a kind and a handler/);
  assert.throws(() => ctx.mail.onResend('k', null), /needs a kind and a handler/);
});

// ── review fixes ──

test('rule 19 — facts given as a function are built for the side the core really uses: an English order whose template has no English side leaves entirely in French', async () => {
  const noEnglish = { ...shipped('session_booking_confirmation'), subjectEn: '', bodyEn: '' };
  const frenchFacts = { ...facts, sessionPeople: '2 personnes' };
  const englishFacts = { ...facts, resourceNameLower: 'nordic bath', sessionDayLabel: 'Saturday 12 December', sessionPeople: '2 people' };
  const asked = [];
  const factsIn = (lang) => { asked.push(lang); return { vars: lang === 'en' ? englishFacts : frenchFacts, flags: { hasCompanyAddress: false } }; };

  const fallback = harness(noEnglish);
  const out = await fallback.ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', lang: 'en', vars: factsIn });
  assert.equal(out.lang, 'fr');
  assert.deepEqual(asked, ['fr'], 'the facts are asked once the core has fallen back to French');

  const reference = harness(noEnglish);
  await reference.ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', lang: 'fr', vars: frenchFacts, flags: { hasCompanyAddress: false } });
  assert.equal(fallback.sentMessages[0].subject, reference.sentMessages[0].subject);
  assert.equal(fallback.sentMessages[0].text, reference.sentMessages[0].text);
  assert.doesNotMatch(fallback.sentMessages[0].text, /December|people|Hello/);

  const english = harness();
  asked.length = 0;
  await english.ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', lang: 'en', vars: factsIn });
  assert.deepEqual(asked, ['en']);
  assert.match(english.sentMessages[0].text, /- Guests: 2 people/);
});

test('rule 2 — a recording that throws never turns a sent mail into a failure, nor hides the error of a mail that did not leave', async () => {
  const broken = () => ({ record: () => { throw new Error('database is locked'); } });
  const options = (fails) => ({
    mailService: () => ({ async send() { if (fails) throw fails; return { messageId: 'm1' }; } }),
    houseSettings: () => ({}),
    mailLog: broken,
  });
  const record = { kind: 'voucher-link', label: 'Lien', mailKey: 'k:1' };
  const quiet = console.error;
  console.error = () => {};
  try {
    const ok = await createContext('hourly-resources', options(null)).mail.send({ ...mail, record });
    assert.equal(ok.messageId, 'm1');
    await assert.rejects(createContext('hourly-resources', options(new Error('connect ETIMEDOUT'))).mail.send({ ...mail, record }), /ETIMEDOUT/);
  } finally {
    console.error = quiet;
  }
});

test('rule 2 — a plugin cannot record a kind of the core, name a template of its own, or send a malformed record', async () => {
  const { ctx, sentMessages, recorded } = harness();
  await assert.rejects(ctx.mail.send({ ...mail, record: { kind: 'visit-payment-request', label: 'Lien', mailKey: 'visit-link:1' } }), /belongs to the core/);
  await assert.rejects(ctx.mail.send({ ...mail, record: { kind: 'k', label: '', mailKey: 'm' } }), /needs a kind, a label and a mailKey/);
  await assert.rejects(ctx.mail.send({ ...mail, record: { kind: 'k', label: 'l', mailKey: 'm', saleId: 'abc' } }), /saleId/);
  assert.equal(sentMessages.length, 0, 'refused before anything leaves');

  await ctx.mail.send({ ...mail, templateId: 99, record: { kind: 'k', label: 'l', mailKey: 'm', ownerPluginId: 'someone-else', reservationId: 4 } });
  assert.equal(recorded[0].templateId, null, 'the template of a row is the core\'s to name');
  assert.equal(recorded[0].ownerPluginId, 'hourly-resources');
  assert.equal(recorded[0].reservationId, undefined, 'only the keys of the contract travel');
});
