// specs/emails/stay-confirmation-calendar-invitation.md rules 2 and 9, specs/plugins/plugins-phase-1-sdk.md rule 71 — `sendTemplate({ invitation: { …, cancel: true, confirmationMailKey } })` takes the confirmation's event back: same UID,
// METHOD:CANCEL, a SEQUENCE above every request sent (the larger of the confirmations sent and the seconds since 2026-01-01, the clock of
// session-confirmation-warm-and-calendar rule 9 — loop 2 round 3, emails-d1), and `ctx.mail.sentCount` tells whether one was. Also the session builder's `cancel` mode.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const { mock } = require('node:test');
const assert = require('node:assert/strict');

const { createContext } = require('../plugins/sdk/createContext');
const { buildSessionInvitation } = require('../domains/reservations/utils/sessionInvitation');

function harness() {
  const messages = [];
  const state = { fails: false };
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

const INVITATION = {
  uid: 'session-REF', date: '2026-12-12', start: '18:00', end: '20:00', attendee: { name: 'Marie', email: 'marie@example.test' }, summaryName: 'Bain nordique', // date-literal-ok: an injected input
};
const facts = { resourceNameLower: 'bain nordique', sessionDayLabel: 'samedi 12 décembre', sessionStartLabel: '18 h', sessionEndLabel: '20 h', clientFirstName: 'Marie' };
// One booking per test: the history is shared by the file, so each test counts its own mail keys.
const confirm = (ctx, ref) => ctx.mail.sendTemplate({
  stableKey: 'session_booking_confirmation',
  to: 'marie@example.test',
  vars: { ...facts, resourceName: 'Bain nordique', sessionStartLabel: '18 h', sessionEndLabel: '20 h', sessionPeople: '2 personnes', companyName: 'Solio' },
  invitation: { ...INVITATION, uid: `session-${ref}` },
  key: `session-booking:${ref}`,
  record: { kind: 'session-booking', label: 'Confirmation de séance', mailKey: `session-booking:${ref}` },
});
const cancel = (ctx, ref) => ctx.mail.sendTemplate({
  stableKey: 'session_cancellation_notice',
  to: 'marie@example.test',
  vars: facts,
  invitation: { ...INVITATION, uid: `session-${ref}`, cancel: true, confirmationMailKey: `session-booking:${ref}` },
  key: `session-cancellation:${ref}`,
  record: { kind: 'session-cancellation', label: 'Annulation de séance', mailKey: `session-cancellation:${ref}` },
});
const lines = (message) => message.icalEvent.content.replace(/\r\n /g, '').split('\r\n');

const sequenceOf = (message) => Number(lines(message).find((l) => l.startsWith('SEQUENCE:')).slice('SEQUENCE:'.length));

test('rule 9 — after two confirmations the cancel carries a SEQUENCE above both, on the same UID, METHOD:CANCEL, no reminder', async () => {
  const { ctx, messages } = harness();
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 7, 14, 0, 0) }); // date-literal-ok: a pinned clock, nothing compares it with today
  try {
    await confirm(ctx, 'A1');
    mock.timers.tick(5000);
    await confirm(ctx, 'A1');
    mock.timers.tick(5000);
    const done = await cancel(ctx, 'A1');
    assert.equal(done.sent, true);
  } finally { mock.timers.reset(); }
  const message = messages[2];
  assert.equal(message.icalEvent.method, 'CANCEL');
  const ics = lines(message);
  assert.ok(ics.includes('METHOD:CANCEL') && ics.includes('STATUS:CANCELLED'));
  assert.ok(sequenceOf(message) > sequenceOf(messages[1]) && sequenceOf(messages[1]) > sequenceOf(messages[0]), 'the cancel outranks every request sent');
  assert.equal(ics.find((l) => l.startsWith('UID:')), lines(messages[0]).find((l) => l.startsWith('UID:')));
  assert.ok(ics.includes('UID:session-A1@guestflow'));
  assert.equal(ics.includes('BEGIN:VALARM'), false);
  assert.match(message.subject, /est annulé$/);
});

test('rule 9 — the mail text says nothing of the calendar, and the part is the core\'s (a plugin cannot pass its own)', async () => {
  const { ctx, messages } = harness();
  await confirm(ctx, 'B1');
  await cancel(ctx, 'B1');
  assert.equal(/calendrier|agenda/i.test(messages[1].text), false);
  await ctx.mail.send({ to: 'a@b.test', subject: 's', text: 't', icalEvent: { method: 'CANCEL', filename: 'x.ics', content: 'BEGIN:VCALENDAR' } });
  assert.equal(messages[2].icalEvent, undefined);
});

test('rule 9 — a request still counts only sent rows of its own mail key: the cancel\'s own key never moves the SEQUENCE', async () => {
  const { ctx, messages } = harness();
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 7, 14, 0, 0) }); // date-literal-ok: a pinned clock, nothing compares it with today
  try {
    await confirm(ctx, 'C1');
    mock.timers.tick(5000);
    await cancel(ctx, 'C1');
    await cancel(ctx, 'C1');
  } finally { mock.timers.reset(); }
  // The clock is frozen between the two cancels: only the confirmations' count could move the figure, and the cancel's own sent rows (1, then 2) do not.
  assert.equal(sequenceOf(messages[2]), sequenceOf(messages[1]), 'one confirmation sent: the cancel keeps its SEQUENCE however often it is re-sent');
  assert.ok(sequenceOf(messages[1]) > sequenceOf(messages[0]));
});

test('rule 10 — ctx.mail.sentCount says how many times a recorded message was sent; a failed attempt is not one', async () => {
  const { ctx, state } = harness();
  assert.equal(ctx.mail.sentCount('session-booking:D1'), 0);
  state.fails = true;
  await assert.rejects(confirm(ctx, 'D1'), /ETIMEDOUT/);
  assert.equal(ctx.mail.sentCount('session-booking:D1'), 0);
  state.fails = false;
  await confirm(ctx, 'D1');
  assert.equal(ctx.mail.sentCount('session-booking:D1'), 1);
  assert.equal(ctx.mail.sentCount(''), 0);
  assert.equal(ctx.mail.sentCount(null), 0);
});

test('rule 3 — the session builder in cancel mode: same UID and file name, CANCEL, no description, no reminder', () => {
  const ics = buildSessionInvitation({
    lang: 'fr', now: new Date('2026-12-07T14:00:00Z'), settings: { companyName: 'Solio', companyEmail: 'c@solio.fr' }, // date-literal-ok: an injected input
    invitation: { ...INVITATION, sequence: 1 }, facts: { routeUrl: 'https://example.test/r' }, cancel: true,
  });
  assert.equal(ics.method, 'CANCEL');
  assert.equal(ics.filename, 'bain-nordique-2026-12-12.ics'); // date-literal-ok: a file name
  const content = ics.content.replace(/\r\n /g, '');
  assert.ok(content.includes('UID:session-REF@guestflow') && content.includes('SEQUENCE:1') && content.includes('STATUS:CANCELLED'));
  assert.equal(/DESCRIPTION|VALARM/.test(content), false);
});
