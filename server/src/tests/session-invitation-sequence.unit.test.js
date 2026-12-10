// specs/emails/session-confirmation-warm-and-calendar.md rule 9 (loop 2 round 2, emails-c2) — the invitation of a re-sent confirmation moves the SAME event, so its SEQUENCE rises (RFC 5546 §2.1.4):
// it is the number of earlier SENT rows of the same message (`mailKey`), 0 on the first send; a failed attempt does not count.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { createContext } = require('../plugins/sdk/createContext');
const { buildSessionInvitation } = require('../utils/sessionInvitation');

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

test('rule 9 — the first send is SEQUENCE:0, a re-send after a move SEQUENCE:1 with the new hour, then 2', async () => {
  const { ctx, messages } = harness();
  await send(ctx, '16:00');
  await send(ctx, '17:00');
  await send(ctx, '18:00');
  assert.deepEqual(messages.map(sequenceOf), ['0', '1', '2']);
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
  assert.deepEqual(messages.map(sequenceOf), ['0', '0']);
});

test('rule 9 — the builder: an invitation without a sequence is SEQUENCE:0', () => {
  const ics = buildSessionInvitation({
    lang: 'fr', now: new Date('2026-12-07T14:00:00Z'), settings: {}, // date-literal-ok: an injected input
    invitation: { uid: 'u', date: '2026-12-12', start: '18:00', end: '20:00', attendee: { name: 'A', email: 'a@exemple.fr' }, summaryName: 'Bain' }, // date-literal-ok:
    facts: {},
  });
  assert.match(ics.content, /\r\nSEQUENCE:0\r\n/);
});
