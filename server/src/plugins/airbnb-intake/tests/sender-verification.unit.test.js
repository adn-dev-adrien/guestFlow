// specs/platforms/airbnb-mail-intake.md rule 22 — a mail the receiving server did not authenticate is never
// applied on its own: it becomes a proposal with a warning, and never shadows the genuine mail.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { buildModel, TABLE_SQL, addSenderVerifiedColumn } = require('../intakesModel');
const { PLACEHOLDER, mail, setup } = require('./serviceFixtures');
const { SENT_AT } = require('./fixtures');

test('rule 22: a forged mail on an untouched fiche becomes a proposal, nothing is written', async () => {
  const { service, intakes, calls } = setup([mail({ authenticated: false })]);
  assert.deepEqual(await service.runPass(), { read: 1, proposed: 1 });
  assert.equal(calls.updates.length, 0);
  assert.equal(intakes.get(1).senderVerified, false);
  assert.equal(service.blockFor(PLACEHOLDER.id).senderUnverified, true);
});

test('rule 22: no authentication verdict at all counts as unverified', async () => {
  const { service, calls } = setup([mail()]);
  assert.equal((await service.runPass()).proposed, 1);
  assert.equal(calls.updates.length, 0);
});

test('rule 22: an authenticated mail still fills the untouched fiche', async () => {
  const { service, calls } = setup([mail({ authenticated: true })]);
  assert.deepEqual(await service.runPass(), { read: 1, applied: 1 });
  assert.equal(calls.updates.length, 1);
  assert.equal(service.blockFor(PLACEHOLDER.id).senderUnverified, false);
});

test('rule 22: a forged proposal does not shadow the genuine mail with the same confirmation code', async () => {
  const { service, intakes, calls } = setup([mail({ messageId: '<forged>', authenticated: false }), mail({ messageId: '<real>', authenticated: true })]);
  assert.deepEqual(await service.runPass(), { read: 2, proposed: 1, applied: 1 });
  assert.equal(intakes.get(2).status, 'applied');
  assert.equal(calls.updates.length, 1);
  assert.equal(service.blockFor(PLACEHOLDER.id).senderUnverified, false);
});

test('rule 22: the operator can apply a proposal from the banner', async () => {
  const { service, calls } = setup([mail({ authenticated: false })]);
  await service.runPass();
  assert.equal(service.applyFromBanner(1).status, 'applied');
  assert.equal(calls.updates.length, 1);
});

test('rule 22 (amended by rule 26): a forged mail that does not parse is kept as an ignored row, the same mail from a verified sender is recorded as an error', async () => {
  const unreadable = mail({ text: 'Code de confirmation : illisible. Vous gagnez : rien.' });
  const forged = setup([{ ...unreadable, authenticated: false }]);
  assert.deepEqual(await forged.service.runPass(), { read: 1 });
  assert.equal(forged.intakes.count(), 0, 'ignored rows are not counted (rule 31)');
  assert.equal(forged.intakes.get(1).status, 'ignored');
  assert.deepEqual(forged.service.attention(), []);
  const verified = setup([{ ...unreadable, authenticated: true }]);
  await verified.service.runPass();
  assert.equal(verified.intakes.count(), 1, 'the branch under test is reached: a parse failure of a verified mail is kept');
  assert.equal(verified.intakes.get(1).status, 'error');
});

test('rule 22: an unverified proposal reaches the dashboard, a verified one does not', async () => {
  const forged = setup([mail({ authenticated: false, authReason: 'no-dkim-result', from: 'automated@airbnb.com' })]);
  await forged.service.runPass();
  assert.deepEqual(forged.service.attention().map((i) => [i.text, i.reservationId]), [['sans signature (adresse automated@airbnb.com non prouvée)', PLACEHOLDER.id]]);
  const edited = setup([mail({ authenticated: true })]);
  edited.intakes.insert({ messageId: 'x', receivedAt: SENT_AT, status: 'proposed', senderVerified: true });
  assert.deepEqual(edited.service.attention(), []);
});

test('rule 22: the authentication settings reach the mailbox reader', async () => {
  const { service, calls } = setup([]);
  await service.runPass();
  assert.equal(calls.readWith.allowedDomains, 'airbnb.com');
  assert.equal(calls.readWith.trustedAuthservId, 'mx.test');
});

test('rule 22: an intakes table created before the check gets the column: applied rows stay verified, open rows are not', () => {
  const db = new Database(':memory:');
  db.exec(TABLE_SQL.replace('    senderVerified INTEGER NOT NULL DEFAULT 0,\n', ''));
  const insert = db.prepare("INSERT INTO airbnb_intakes (messageId, receivedAt, status, appliedAt) VALUES (?, '2026-10-01T00:00:00Z', ?, ?)");
  insert.run('<applied>', 'applied', '2026-10-01 10:00:00');
  insert.run('<proposed>', 'proposed', null);
  insert.run('<pending>', 'pending', null);
  addSenderVerifiedColumn(db);
  addSenderVerifiedColumn(db);
  const model = buildModel(db);
  assert.deepEqual([1, 2, 3].map((id) => model.get(id).senderVerified), [true, false, false]);
});
