require('./isolatedDb');
// specs/emails/site-quote-email.md rule 24 (loop r5, emails-r5-2 / wordpress-site-10, Adrien 2026-11-28) — « the most recent request of an address wins »
// means the most recent one that CAN still be sent: a newer request that is refused never makes an older, sendable one be given up.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

const setDue = (id, ms) => f.db.prepare('UPDATE site_quote_mails SET dueAt = ? WHERE reservationId = ?').run(new Date(ms).toISOString(), id);
const takeDatesOf = (devisId) => {
  const b = f.devisRow(devisId);
  f.db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, platform, adults) VALUES ('reservation', ?, ?, ?, ?, 'booking', 2)").run(b.propertyId, b.clientId, b.startDate, b.endDate);
};

test('rule 24: the newer request has its dates taken inside its window — the older one is sent, never SUPERSEDED', async () => {
  f.resetPending();
  f.setMode('auto');
  const older = f.siteDevis('sendable-a').id;
  const newer = f.siteDevis('sendable-a').id;
  const now = Date.now();
  setDue(older, now - 1 * f.MINUTE);
  setDue(newer, now + 10 * f.MINUTE);
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, now));
  takeDatesOf(newer);
  await f.withProvider(f.fakeProvider(), () => f.flush(deps, now + 11 * f.MINUTE));
  assert.equal(sent.filter((m) => m.to === 'sendable-a@example.fr').length, 1, 'exactly one quote leaves');
  assert.ok(f.logRows(older).some((r) => r.status === 'sent'), 'the older quote is the one');
  assert.ok(!f.logRows(older).some((r) => r.errorMessage === 'SUPERSEDED'));
});

test('rule 24: the newer request is already unsendable when both are due — the older one is sent in the same tick', async () => {
  f.resetPending();
  f.setMode('auto');
  const older = f.siteDevis('sendable-b').id;
  const newer = f.siteDevis('sendable-b').id;
  setDue(older, Date.now() + 1 * f.MINUTE);
  setDue(newer, Date.now() + 6 * f.MINUTE);
  takeDatesOf(newer);
  const { deps, sent } = f.senderDeps();
  await f.withProvider(f.fakeProvider(), () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.filter((m) => m.to === 'sendable-b@example.fr').length, 1);
  assert.ok(f.logRows(older).some((r) => r.status === 'sent'));
  assert.deepEqual(f.logRows(newer), []);
});

test('rule 24: the newer request is deleted inside its window — the older one is sent', async () => {
  f.resetPending();
  f.setMode('auto');
  const older = f.siteDevis('sendable-c').id;
  const newer = f.siteDevis('sendable-c').id;
  const now = Date.now();
  setDue(older, now - 1 * f.MINUTE);
  setDue(newer, now + 10 * f.MINUTE);
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, now));
  f.db.prepare('DELETE FROM reservations WHERE id = ?').run(newer);
  await f.withProvider(f.fakeProvider(), () => f.flush(deps, now + 11 * f.MINUTE));
  assert.equal(sent.filter((m) => m.to === 'sendable-c@example.fr').length, 1);
  assert.ok(f.logRows(older).some((r) => r.status === 'sent'));
});

test('rule 24: a newer request that left still supersedes the older ones (rule 24 unchanged for the sendable case)', async () => {
  f.resetPending();
  f.setMode('auto');
  const older = f.siteDevis('sendable-d').id;
  const newer = f.siteDevis('sendable-d').id;
  const { deps, sent } = f.senderDeps();
  await f.withProvider(f.fakeProvider(), () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.length, 1);
  assert.ok(f.logRows(newer).some((r) => r.status === 'sent'));
  assert.deepEqual(f.logRows(older).map((r) => r.errorMessage), ['SUPERSEDED']);
});

test('rule 24: a throw while judging one waiting row never aborts the tick — the others still go', async () => {
  f.resetPending();
  f.setMode('auto');
  const broken = f.siteDevis('sendable-e').id;
  const fine = f.siteDevis('sendable-f').id;
  const mail = require('../../../domains/emails/utils/siteQuoteMail');
  const real = mail.sendable;
  mail.sendable = (id, today) => {
    if (Number(id) === broken) throw new Error('malformed row');
    return real(id, today);
  };
  try {
    const { deps, sent } = f.senderDeps();
    await f.withProvider(f.fakeProvider(), () => f.flush(deps, f.afterWindow()));
    assert.ok(sent.some((m) => m.to === 'sendable-f@example.fr'), 'the healthy devis is still mailed');
    assert.ok(f.logRows(fine).some((r) => r.status === 'sent'));
  } finally {
    mail.sendable = real;
  }
});

test('rule 24: manual mode — an older due request is queued at once, it never waits for a newer one still inside its window', async () => {
  f.resetPending();
  f.setMode('manual');
  try {
    const older = f.siteDevis('sendable-g').id;
    const newer = f.siteDevis('sendable-g').id;
    const now = Date.now();
    setDue(older, now - 1 * f.MINUTE);
    setDue(newer, now + 10 * f.MINUTE);
    const { deps } = f.senderDeps();
    const summary = await f.withProvider(f.fakeProvider(), () => f.flush(deps, now));
    assert.equal(summary.queued, 1, 'the older devis is queued in « E-mails à envoyer » straight away');
    assert.ok(f.db.prepare('SELECT 1 FROM email_manual_queue WHERE reservationId = ?').get(older));
  } finally {
    f.setMode('auto');
  }
});
