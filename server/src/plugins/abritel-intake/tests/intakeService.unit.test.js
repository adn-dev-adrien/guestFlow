// specs/platforms/abritel-mail-intake.md rules 6-8 — match and apply.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, PLACEHOLDER } = require('./serviceFixtures');
const { bookingMail, REPLY_TO } = require('./fixtures');

test('an untouched iCal fiche is filled on its own, relay address included', async () => {
  const { service, calls, row } = setup();
  await service.runPass();
  assert.equal(row().status, 'applied');
  const [{ id, patch, opts }] = calls.updates;
  assert.equal(id, PLACEHOLDER.id);
  assert.deepEqual(opts.client, { firstName: 'Lucas', lastName: 'MARTIN', email: REPLY_TO, phone: '+33600000001' });
  assert.deepEqual([patch.reservationNumber, patch.adults, patch.children, patch.platformGrossAmount, patch.platformCommissionAmount, patch.platformPayoutAmount],
    ['HA-ABC123', 10, 0, 656, 78.72, 577.28]);
  assert.equal(service.blockFor(PLACEHOLDER.id).status, 'applied');
});

test('cleaning goes on the fiche as a line, the message as a dated note', async () => {
  const mail = { text: bookingMail({ lines: [['2 nuits', '616,00'], ['Frais de nettoyage', '40,00']], message: 'Nous arrivons tard.' }) };
  const { service, calls } = setup({ mail });
  await service.runPass();
  const [{ patch }] = calls.updates;
  assert.deepEqual(patch.customOptions.map((o) => [o.description, o.amount]), [['Frais de nettoyage (Abritel)', 40]]);
  assert.equal(patch.platformOptionsAmount, 40);
  assert.equal(patch.notes, 'Abritel, 29/12 :\nNous arrivons tard.');
});

test('a fiche already edited, or with a contact, is proposed and not written', async () => {
  for (const options of [{ reservations: [{ ...PLACEHOLDER, icalSyncLocked: 1 }] }, { contact: { phone: '+33600000009' } }, { autoApply: false }]) {
    const { service, calls, row } = setup(options);
    await service.runPass();
    assert.equal(row().status, 'proposed');
    assert.equal(calls.updates.length, 0);
  }
});

test('« Appliquer » keeps the record of a guest who already has an e-mail', async () => {
  const { service, calls, row } = setup({ contact: { email: 'lucas@example.org' } });
  await service.runPass();
  assert.equal(service.applyFromBanner(row().id).status, 'applied');
  assert.equal(calls.updates[0].opts.client, undefined);
  assert.equal(service.applyFromBanner(row().id).status, 'applied');
  assert.equal(calls.updates.length, 1, 'never written twice');
});

test('no fiche yet: the mail waits; an unknown listing says its number', async () => {
  const none = setup({ reservations: [] });
  await none.service.runPass();
  assert.equal(none.row().status, 'pending');
  const unmapped = setup({ listingNumbers: { 1: '999999' } });
  await unmapped.service.runPass();
  assert.equal(unmapped.row().status, 'pending');
  assert.match(unmapped.row().error, /n°2577203/);
});

test('a cancelled fiche and another platform are never chosen', async () => {
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  for (const r of [{ ...PLACEHOLDER, cancelledAt: '2026-12-29' }, { ...PLACEHOLDER, platform: 'Airbnb' }]) {
    const { service, row } = setup({ reservations: [r] });
    await service.runPass();
    assert.equal(row().status, 'pending');
  }
});

test('an unverified sender is only proposed, and its Reply-To is not kept', async () => {
  const { service, calls, row } = setup({ mail: { authenticated: false } });
  await service.runPass();
  assert.equal(row().status, 'proposed');
  assert.equal(JSON.parse(row().parsed).email, '');
  assert.equal(calls.updates.length, 0);
  assert.equal(service.blockFor(PLACEHOLDER.id).senderUnverified, true);
  assert.equal(service.attention().length, 1);
});

test('a relay address on another domain is refused', async () => {
  for (const replyTo of ['lucas@example.org', 'x@messages.homeaway.com.evil.test', 'x@evilmessages.homeaway.com', null]) {
    const { service, calls } = setup({ mail: { replyTo } });
    await service.runPass();
    assert.equal(calls.updates[0].opts.client.email, '', String(replyTo));
  }
});

test('a second mail of the same booking is ignored; a started stay is refused', async () => {
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  const twice = setup({ mails: ['<a>', '<b>'].map((messageId) => ({ messageId, receivedAt: '2026-12-29T09:00:00.000Z', text: bookingMail(), authenticated: true })) });
  await twice.service.runPass();
  assert.equal(twice.calls.updates.length, 1);
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  const late = setup({ today: '2027-01-03' });
  await late.service.runPass();
  assert.equal(late.row().status, 'error');
  assert.equal(late.calls.updates.length, 0);
});

test('the same nights booked again: the cancelled booking\'s mail never fills the next guest\'s fiche', async () => {
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  const mails = [['<b>', '2026-12-29T12:00:00.000Z', 'HA-NEW456'], ['<a>', '2026-12-29T09:00:00.000Z', 'HA-OLD123']]
    .map(([messageId, receivedAt, code]) => ({ messageId, receivedAt, text: bookingMail({ code }), replyTo: REPLY_TO, authenticated: true }));
  const { service, calls } = setup({ mails });
  await service.runPass();
  assert.deepEqual(calls.updates.map((u) => u.patch.reservationNumber), ['HA-NEW456']);
  // An unverified mail sets nothing aside.
  const forged = setup({ mails: [{ ...mails[0], authenticated: false }, mails[1]] });
  await forged.service.runPass();
  assert.deepEqual(forged.calls.updates.map((u) => u.patch.reservationNumber), ['HA-OLD123']);
});

test('a fiche filled without an address says so until one is typed', async () => {
  const without = setup({ mail: { replyTo: null } });
  await without.service.runPass();
  assert.equal(without.service.blockFor(PLACEHOLDER.id).emailMissing, true);
});

test('a mail that does not add up writes nothing and is reported; another kind of mail is ignored', async () => {
  const wrong = setup({ mail: { text: bookingMail({ commission: '1,00' }) } });
  await wrong.service.runPass();
  assert.equal(wrong.row().status, 'error');
  assert.equal(wrong.calls.updates.length, 0);
  const reply = setup({ mail: { text: 'Lucas a répondu à votre message' } });
  await reply.service.runPass();
  assert.equal(reply.row().status, 'ignored');
});

test('nothing is read until a property is tied to a listing', async () => {
  const { service } = setup({ listingNumbers: {} });
  assert.deepEqual(await service.runPass(), { skipped: 'Aucun logement relié à une annonce Abritel' });
});
