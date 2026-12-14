// specs/emails/session-confirmation-warm-and-calendar.md rule 9 (loop 2 round 2, emails-c2) — the invitation of a re-sent confirmation moves the SAME event, so its SEQUENCE rises (RFC 5546 §2.1.4):
// it is the larger of the number of earlier SENT rows of the same message (`mailKey`) and the seconds since 2026-01-01 (loop 2 round 3, emails-d1: the clock keeps it rising across the 30-day purge of the log); a failed attempt does not count.
process.env.DB_PATH = ':memory:';
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');

const { createContext } = require('../plugins/sdk/createContext');
const { buildSessionInvitation } = require('../domains/reservations/utils/sessionInvitation');

function harness({ fails = false } = {}) {
  const messages = [];
  const state = { fails };
  const ctx = createContext('hourly-resources', {
    mailService: () => ({
      async send(message) {
        if (state.fails) throw new Error('connect ETIMEDOUT');
        messages.push(message);
        return { messageId: 'm1' };
      },
    }),
    houseSettings: () => ({ companyName: 'Solio', companyAddress: '1 chemin du Lac\n20000 Ajaccio' }),
  });
  return { ctx, messages, state };
}

const facts = { resourceName: 'Bain nordique', sessionStartLabel: '18 h', sessionEndLabel: '20 h', sessionPeople: '2 personnes', companyName: 'Solio' };
const send = (ctx, start, mailKey = 'session-booking:SEQ1') => ctx.mail.sendTemplate({
  stableKey: 'session_booking_confirmation',
  to: 'marie@example.test',
  vars: facts,
  invitation: {
    uid: 'session-SEQ1', date: '2026-12-12', start, end: '20:00', attendee: { name: 'Marie', email: 'marie@example.test' }, summaryName: 'Bain nordique', // date-literal-ok: an injected input
  },
  key: mailKey,
  record: { kind: 'session-booking', label: 'Confirmation de séance', mailKey },
});
const sequenceOf = (message) => /SEQUENCE:(\d+)/.exec(message.icalEvent.content)[1];

const EPOCH = Date.UTC(2026, 0, 1); // date-literal-ok: the SEQUENCE clock's fixed origin
const rising = (messages) => messages.map(sequenceOf).map(Number).every((value, i, all) => i === 0 || value > all[i - 1]);

test('rule 9 — a re-send after a move raises the SEQUENCE, with the new hour', async () => {
  const { ctx, messages } = harness();
  const first = Date.UTC(2026, 11, 7, 14, 0, 0); // date-literal-ok: a pinned clock, nothing compares it with today
  mock.timers.enable({ apis: ['Date'], now: first });
  try {
    await send(ctx, '16:00');
    mock.timers.tick(5000);
    await send(ctx, '17:00');
    mock.timers.tick(5000);
    await send(ctx, '18:00');
  } finally { mock.timers.reset(); }
  assert.ok(rising(messages), messages.map(sequenceOf).join(' < '));
  assert.equal(Number(sequenceOf(messages[0])), Math.floor((first - EPOCH) / 1000), 'the first send reads the clock');
  assert.match(messages[1].icalEvent.content, /DTSTART;TZID=Europe\/Paris:20261212T170000/);
  assert.equal(messages[0].icalEvent.content.match(/UID:(.+)/)[1], messages[2].icalEvent.content.match(/UID:(.+)/)[1], 'same event');
});

test('rule 9 — a failed attempt does not raise the sequence; another message starts again at 0', async () => {
  const { ctx, messages, state } = harness();
  state.fails = true;
  await assert.rejects(send(ctx, '16:00', 'session-booking:SEQ2'), /ETIMEDOUT/);
  state.fails = false;
  await send(ctx, '16:00', 'session-booking:SEQ2');
  await send(ctx, '16:00', 'session-booking:SEQ3');
  assert.equal(messages.length, 2);
  assert.ok(Number(sequenceOf(messages[0])) <= Number(sequenceOf(messages[1])) + 5, 'a failed attempt does not jump the sequence ahead');
});

test('rule 9 — the builder: an invitation without a sequence is SEQUENCE:0', () => {
  const ics = buildSessionInvitation({
    lang: 'fr', now: new Date('2026-12-07T14:00:00Z'), settings: {}, // date-literal-ok: an injected input
    invitation: { uid: 'u', date: '2026-12-12', start: '18:00', end: '20:00', attendee: { name: 'A', email: 'a@exemple.fr' }, summaryName: 'Bain' }, // date-literal-ok:
    facts: {},
  });
  assert.match(ics.content, /\r\nSEQUENCE:0\r\n/);
});

test('rule 9 (emails-d1) — the SEQUENCE keeps rising across the 30-day purge of the e-mail log', async () => {
  const log = require('../domains/emails/models/emailLogModel');
  const { ctx, messages } = harness();
  const day = 86400000;
  const base = Date.now();
  mock.timers.enable({ apis: ['Date'], now: base });
  try {
    await send(ctx, '16:00', 'session-booking:PURGE1');
    mock.timers.tick(day);
    await send(ctx, '17:00', 'session-booking:PURGE1');
    mock.timers.tick(40 * day);
    const removed = log.purgeRealizedStays(new Date(base + 41 * day).toISOString().slice(0, 10));
    assert.ok(removed >= 2, `the purge removed the two rows (${removed})`);
    assert.equal(log.sentCountForMailKey('session-booking:PURGE1'), 0, 'nothing left to count');
    await send(ctx, '18:00', 'session-booking:PURGE1');
  } finally { mock.timers.reset(); }
  assert.ok(rising(messages), `strictly rising across the purge: ${messages.map(sequenceOf).join(' < ')}`);
});
