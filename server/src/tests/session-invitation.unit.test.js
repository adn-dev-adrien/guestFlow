// specs/emails/session-confirmation-warm-and-calendar.md rules 8-12 — the calendar invitation of a session confirmation.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildSessionInvitation, foldLine, escapeText, parisToUtc,
} = require('../domains/reservations/utils/sessionInvitation');

const SETTINGS = {
  companyName: 'Domaine Solio',
  companyAddress: '215 Côte de Japperenard\n07290 Satillieu',
  companyEmail: 'contact@domainesolio.com',
  companyPhone: '06 15 73 93 37',
  companyPosition: '45.1615892, 4.6299588',
};
const INVITATION = {
  uid: 'session-3f9a1c7e', date: '2026-12-12', start: '18:00', end: '20:00', attendee: { name: 'Camille Martin', email: 'camille.martin@exemple.fr' }, summaryName: 'Bain nordique', // date-literal-ok: a pure input — `now` is injected, the day only formatted
};
const FACTS = {
  sessionStartLabel: '18 h', sessionEndLabel: '20 h', sessionPeople: '4 personnes', routeUrl: 'https://www.google.com/maps/dir/?api=1&destination=45.1,4.6', bringsTowel: true, providedRobesOnly: true,
};
const NOW = new Date('2026-12-07T14:00:00Z'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
const build = (over = {}) => buildSessionInvitation({
  lang: 'fr', now: NOW, settings: SETTINGS, invitation: INVITATION, facts: FACTS, ...over,
});
/** The logical lines of an ICS: continuation lines glued back. */
const unfolded = (content) => content.replace(/\r\n /g, '').split('\r\n');

test('rule 8 — a METHOD:REQUEST file named after the resource and the date, CRLF everywhere', () => {
  const ics = build();
  assert.equal(ics.method, 'REQUEST');
  assert.equal(ics.filename, 'bain-nordique-2026-12-12.ics');
  assert.match(ics.content, /^BEGIN:VCALENDAR\r\n/);
  assert.ok(ics.content.includes('\r\nMETHOD:REQUEST\r\n'));
  assert.ok(ics.content.endsWith('END:VCALENDAR\r\n'));
  assert.equal(ics.content.replace(/\r\n/g, '').includes('\n'), false, 'no bare line feed');
});

test('rule 9 — hours in Europe/Paris with their VTIMEZONE, title « resource · house », CONFIRMED', () => {
  const lines = unfolded(build().content);
  assert.ok(lines.includes('BEGIN:VTIMEZONE') && lines.includes('TZID:Europe/Paris'));
  assert.ok(lines.includes('DTSTART;TZID=Europe/Paris:20261212T180000'));
  assert.ok(lines.includes('DTEND;TZID=Europe/Paris:20261212T200000'));
  assert.ok(lines.includes('SUMMARY:Bain nordique · Domaine Solio'));
  assert.ok(lines.includes('STATUS:CONFIRMED'));
  assert.ok(lines.includes('SEQUENCE:0'));
  assert.ok(lines.includes('DTSTAMP:20261207T140000Z'));
});

test('rule 9 — LOCATION is exactly the address set in the house, line breaks turned into « , », and absent without an address', () => {
  assert.ok(unfolded(build().content).includes('LOCATION:215 Côte de Japperenard\\, 07290 Satillieu'));
  const none = build({ settings: { ...SETTINGS, companyAddress: '', companyPosition: '' } });
  assert.equal(unfolded(none.content).some((l) => l.startsWith('LOCATION')), false);
});

test('rule 9 — DESCRIPTION: hours and people, arrival, the bag sentence of the mail, the directions, the phone', () => {
  const description = unfolded(build().content).find((l) => l.startsWith('DESCRIPTION:Séance'));
  assert.ok(description.includes('Séance de 18 h à 20 h\\, 4 personnes.'));
  assert.ok(description.includes('Arrivez une dizaine de minutes avant'));
  assert.ok(description.includes('Dans votre sac : un maillot de bain et une serviette. Peignoirs et chaussures vous attendront sur place.'));
  assert.ok(description.includes('Itinéraire : https://www.google.com/maps/dir/'));
  assert.ok(description.includes('Une question ou un imprévu : 06 15 73 93 37'));
  assert.ok(unfolded(build().content).includes(`URL:${FACTS.routeUrl}`));
});

test('rule 9 — the English invitation speaks English', () => {
  const ics = build({
    lang: 'en', facts: { ...FACTS, sessionPeople: '4 people', bringsTowel: false, providedBoth: true, providedRobesOnly: false },
  });
  const description = unfolded(ics.content).find((l) => l.startsWith('DESCRIPTION:Session'));
  assert.ok(description.includes('Session from 18 h to 20 h\\, 4 people.'));
  assert.ok(description.replace(/\\,/g, ',').includes('In your bag: a swimsuit. Bathrobes, towels and shoes will be waiting for you.'));
});

test('rule 9 — the UID is stable across resends (SEQUENCE 0, same UID), on a fixed domain (a changed house e-mail never duplicates the event)', () => {
  const first = build({ now: new Date('2026-12-07T14:00:00Z') }); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  const again = build({ now: new Date('2026-12-08T09:30:00Z') }); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  const uid = (ics) => unfolded(ics.content).find((l) => l.startsWith('UID:'));
  assert.equal(uid(first), 'UID:session-3f9a1c7e@guestflow');
  assert.equal(uid(first), uid(again));
});

test('rule 12 — organizer is the house e-mail (else the SMTP sender); the attendee is asked for no reply (RSVP=FALSE)', () => {
  const lines = unfolded(build().content);
  assert.ok(lines.includes('ORGANIZER;CN="Domaine Solio":mailto:contact@domainesolio.com'));
  assert.ok(lines.includes('ATTENDEE;CN="Camille Martin";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:camille.martin@exemple.fr'));
  const fallback = unfolded(build({ settings: { ...SETTINGS, companyEmail: '' }, fromAddress: 'noreply@solio.fr' }).content);
  assert.ok(fallback.includes('ORGANIZER;CN="Domaine Solio":mailto:noreply@solio.fr'));
});

test('rule 11 — GEO, the Apple structured location and the travel advisory only with a position', () => {
  const lines = unfolded(build().content);
  assert.ok(lines.includes('GEO:45.1615892;4.6299588'));
  const apple = lines.find((l) => l.startsWith('X-APPLE-STRUCTURED-LOCATION'));
  assert.ok(apple.includes('X-TITLE="215 Côte de Japperenard, 07290 Satillieu"') && apple.endsWith(':geo:45.1615892,4.6299588'));
  assert.ok(lines.includes('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC'));
  const without = unfolded(build({ settings: { ...SETTINGS, companyPosition: '' } }).content).join('\n');
  assert.equal(/GEO:|X-APPLE/.test(without), false);
});

test('rule 10 — the reminder is the day before at 18 h Paris, said relative to the start (Outlook honours only that), with the day\'s DST', () => {
  const winter = unfolded(build().content);
  assert.ok(winter.includes('TRIGGER;RELATED=START:-PT1440M'));
  assert.ok(winter.includes('ACTION:DISPLAY'));
  const summer = unfolded(build({ now: new Date('2026-07-01T10:00:00Z'), invitation: { ...INVITATION, date: '2026-07-12' } }).content); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  assert.ok(summer.includes('TRIGGER;RELATED=START:-PT1440M'));
  // Across the spring change (29/03/2026 02:00): the day before 18 h to the 29th at 18 h is 23 hours.
  const dst = unfolded(build({ now: new Date('2026-03-01T10:00:00Z'), invitation: { ...INVITATION, date: '2026-03-29' } }).content); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  assert.ok(dst.includes('TRIGGER;RELATED=START:-PT1380M'));
  assert.equal(parisToUtc('2026-03-28', '18:00').toISOString(), '2026-03-28T17:00:00.000Z'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  assert.equal(parisToUtc('2026-03-29', '18:00').toISOString(), '2026-03-29T16:00:00.000Z'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
});

test('rule 10 — a reminder already past at send time is left out', () => {
  const late = build({ now: new Date('2026-12-11T19:00:00Z') }); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  assert.equal(late.content.includes('VALARM'), false);
});

test('rule 10 — a session at 18:30 keeps the day-before alarm at 18 h', () => {
  const lines = unfolded(build({ invitation: { ...INVITATION, start: '18:30', end: '19:30' } }).content);
  assert.ok(lines.includes('DTSTART;TZID=Europe/Paris:20261212T183000'));
  assert.ok(lines.includes('TRIGGER;RELATED=START:-PT1470M'));
});

test('edge — `;` `,` accents and line breaks are escaped; no line passes 75 octets; no accent is cut', () => {
  const nasty = { ...SETTINGS, companyName: 'Maison; des, Écrins \\ 🏔️', companyAddress: 'Hameau de l’Écureuil, ligne 2; bis\nSatillieu' };
  const ics = build({ settings: nasty, invitation: { ...INVITATION, summaryName: 'Bain; nordique, très chaud' } });
  for (const line of ics.content.split('\r\n')) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `${Buffer.byteLength(line, 'utf8')} octets: ${line}`);
  }
  const joined = unfolded(ics.content);
  assert.ok(joined.includes('SUMMARY:Bain\\; nordique\\, très chaud · Maison\\; des\\, Écrins \\\\ 🏔️'));
  assert.ok(joined.includes('LOCATION:Hameau de l’Écureuil\\, ligne 2\\; bis\\, Satillieu'));
  assert.equal(ics.content.includes('�'), false);
});

test('folding — a long line continues on lines that start with one space and unfolds back to the same text', () => {
  const long = `DESCRIPTION:${'é'.repeat(100)}`;
  const folded = foldLine(long);
  assert.ok(folded.includes('\r\n '));
  assert.equal(folded.replace(/\r\n /g, ''), long);
  assert.ok(folded.split('\r\n').every((l) => Buffer.byteLength(l, 'utf8') <= 75));
});

test('escapeText — backslash, semicolon, comma and newline', () => {
  assert.equal(escapeText('a\\b;c,d\ne'), 'a\\\\b\\;c\\,d\\ne');
});

test('rule 8 — no usable date or time says nothing (null)', () => {
  assert.equal(build({ invitation: { ...INVITATION, date: 'demain' } }), null);
  assert.equal(build({ invitation: { ...INVITATION, uid: '' } }), null);
});

// ── the SDK carries it: `ctx.mail.sendTemplate({ invitation })` ──

const { createContext } = require('../plugins/sdk/createContext');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const shipped = (key) => ({ ...DEFAULT_TEMPLATES.find((t) => t.stableKey === key), id: 5, enabled: 1 });
function harness(template = shipped('session_booking_confirmation')) {
  const sent = [];
  const ctx = createContext('hourly-resources', {
    mailService: () => ({ async send(message) { sent.push(message); return { messageId: 'm1' }; } }),
    houseSettings: () => SETTINGS,
    mailLog: () => ({ record: () => {} }),
    templates: () => ({ findByStableKey: (key) => (key === template.stableKey ? template : undefined) }),
  });
  return { ctx, sent };
}
const mailFacts = {
  resourceName: 'Bain nordique', resourceNameLower: 'bain nordique', clientFirstName: 'Camille', sessionDayLabel: 'samedi 12 décembre', sessionDateLong: 'samedi 12 décembre 2026', sessionStartLabel: '18 h', sessionEndLabel: '20 h', sessionPeople: '4 personnes', sessionPaid: '80,00 €',
};

test('rule 8 — sendTemplate with an invitation sends the REQUEST file with the mail, built from the facts the mail was rendered with', async () => {
  const { ctx, sent } = harness();
  await ctx.mail.sendTemplate({
    stableKey: 'session_booking_confirmation', to: 'camille.martin@exemple.fr', vars: mailFacts, flags: { bringsTowel: true, providedRobesOnly: true }, invitation: INVITATION,
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].icalEvent.method, 'REQUEST');
  assert.equal(sent[0].icalEvent.filename, 'bain-nordique-2026-12-12.ics');
  const lines = unfolded(sent[0].icalEvent.content);
  assert.ok(lines.includes('LOCATION:215 Côte de Japperenard\\, 07290 Satillieu'), 'the address of the house, read at send time');
  const description = lines.find((l) => l.startsWith('DESCRIPTION:Séance'));
  assert.ok(description.includes('Séance de 18 h à 20 h\\, 4 personnes.'), 'the facts of the mail');
  assert.ok(description.includes('Peignoirs et chaussures vous attendront sur place.'));
  assert.ok(description.includes('destination=45.1615892\\,4.6299588'), 'the route the mail carries (the comma escaped like any TEXT)');
});

test('rule 9 — « Renvoyer » sends the same event again: the same UID, never a duplicate', async () => {
  const { ctx, sent } = harness();
  for (let i = 0; i < 2; i += 1) {
    await ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'camille.martin@exemple.fr', vars: mailFacts, invitation: INVITATION });
  }
  const uids = sent.map((m) => unfolded(m.icalEvent.content).find((l) => l.startsWith('UID:')));
  assert.equal(uids[0], uids[1]);
});

test('rule 8 — an invitation may be a function of the language the mail leaves in: an English mail gets the English name of the resource', async () => {
  const { ctx, sent } = harness();
  await ctx.mail.sendTemplate({
    stableKey: 'session_booking_confirmation', to: 'a@b.test', lang: 'en', vars: { ...mailFacts, sessionPeople: '4 people' }, invitation: (lang) => ({ ...INVITATION, summaryName: lang === 'en' ? 'Nordic bath' : 'Bain nordique' }),
  });
  assert.equal(sent[0].icalEvent.filename, 'nordic-bath-2026-12-12.ics');
  assert.ok(unfolded(sent[0].icalEvent.content).includes('SUMMARY:Nordic bath · Domaine Solio'));
});

test('rule 8 — without `invitation`, no calendar part; a template switched off sends nothing, invitation included; `send` never takes a raw calendar part', async () => {
  const plain = harness();
  await plain.ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', vars: mailFacts });
  assert.equal('icalEvent' in plain.sent[0], false);
  const off = harness({ ...shipped('session_booking_confirmation'), enabled: 0 });
  const out = await off.ctx.mail.sendTemplate({ stableKey: 'session_booking_confirmation', to: 'a@b.test', vars: mailFacts, invitation: INVITATION });
  assert.deepEqual(out, { sent: false, skipped: 'disabled' });
  assert.equal(off.sent.length, 0);
  await plain.ctx.mail.send({ to: 'a@b.test', subject: 'S', text: 'T', icalEvent: { method: 'REQUEST', content: 'x' } });
  assert.equal('icalEvent' in plain.sent[1], false);
});

test('rule 8 — the voucher template carries one too, under its own UID', async () => {
  const sent = [];
  const ctx = createContext('gift-vouchers', {
    mailService: () => ({ async send(message) { sent.push(message); return { messageId: 'm' }; } }),
    houseSettings: () => SETTINGS,
    mailLog: () => ({ record: () => {} }),
    templates: () => ({ findByStableKey: () => shipped('voucher_use_confirmation') }),
  });
  await ctx.mail.sendTemplate({
    stableKey: 'voucher_use_confirmation', to: 'a@b.test', vars: { ...mailFacts, voucherNumber: 'BC-1' }, invitation: { ...INVITATION, uid: 'voucher-use-12' },
  });
  assert.ok(unfolded(sent[0].icalEvent.content).includes('UID:voucher-use-12@guestflow'));
});

// ── the transport and the development outbox ──

test('rule 8 — emailService hands `icalEvent` to the transport; the outbox writes it and the raw message', async () => {
  const { createEmailService } = require('../domains/settings/utils/emailService');
  const handed = [];
  const service = createEmailService(
    {
      host: 'smtp.test', user: 'u', password: 'p', fromEmail: 'contact@domainesolio.com', fromName: 'Solio',
    },
    { transportFactory: () => ({ sendMail: async (message) => { handed.push(message); return { messageId: 'x' }; } }) },
  );
  const icalEvent = build();
  await service.send({
    to: 'a@b.test', subject: 'S', text: 'T', icalEvent,
  });
  assert.equal(handed[0].icalEvent, icalEvent);
  await service.send({ to: 'a@b.test', subject: 'S', text: 'T' });
  assert.equal('icalEvent' in handed[1], false);

  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { writeMessageToOutbox } = require('../domains/settings/utils/mailOutbox');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-outbox-'));
  try {
    const file = await writeMessageToOutbox(dir, {
      to: 'a@b.test', subject: 'S', text: 'T', icalEvent,
    });
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.icalEvent.method, 'REQUEST');
    assert.match(written.mime, /text\/calendar; charset=utf-8; method=REQUEST/);
    assert.match(written.mime, /filename=bain-nordique-2026-12-12\.ics/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rule 9 (shoes, 2026-12-07) — the invitation says the same four sentences as the mail, in its language', () => {
  const cases = [
    [{ providedBoth: true }, 'Bathrobes, towels and shoes will be waiting for you.', 'Peignoirs, serviettes et chaussures vous attendront sur place.'],
    [{ providedRobesOnly: true }, 'Bathrobes and shoes will be waiting for you.', 'Peignoirs et chaussures vous attendront sur place.'],
    [{ providedTowelsOnly: true }, 'Towels and shoes will be waiting for you.', 'Serviettes et chaussures vous attendront sur place.'],
    [{ providedNone: true }, 'Shoes will be waiting for you.', 'Les chaussures vous attendront sur place.'],
  ];
  for (const [flags, en, fr] of cases) {
    const facts = { ...FACTS, providedRobesOnly: false, ...flags };
    const said = (ics) => unfolded(ics.content).find((l) => l.startsWith('DESCRIPTION')).replace(/\\,/g, ',');
    assert.ok(said(build({ facts })).includes(fr), fr);
    assert.ok(said(build({ lang: 'en', facts })).includes(en), en);
  }
});
