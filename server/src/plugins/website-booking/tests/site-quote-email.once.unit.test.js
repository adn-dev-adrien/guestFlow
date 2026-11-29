require('./isolatedDb');
// specs/emails/site-quote-email.md rules 3, 19, 23 (loop r3, RL3-1 / RL3-2) — the automatic quote mail leaves ONCE per devis: a
// later request for the stay (a message, a change of party, a message past the cap) never sends another; a delivery that fails is
// logged and given up, never retried nor queued; an address receives at most one automatic quote mail in 24 h.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

test('rule 23: a message-only or party-changing follow-up after the mail left arms nothing — one mail', async () => {
  f.resetPending();
  f.setMode('auto');
  const { id, token } = f.siteDevis('once-follow');
  const stay = { startDate: f.devisRow(id).startDate, endDate: f.devisRow(id).endDate };
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.length, 1);

  const asked = f.request('once-follow@example.fr', { stay, body: { publicToken: token, message: 'Une question sur le parking' } });
  assert.equal(asked.statusCode, 201);
  const changed = f.request('once-follow@example.fr', { stay, body: { publicToken: token, adults: 4, message: 'Finalement quatre' } });
  assert.equal(changed.statusCode, 201);
  assert.ok(f.entry(id).sentAt, 'the row stays « done »');
  await f.withProvider(null, () => f.flush(deps, f.afterWindow() + 60 * f.MINUTE));
  assert.equal(sent.length, 1);
  assert.equal(f.logRows(id).length, 1);
});

test('rule 23: past the message cap a request arms nothing either', async () => {
  f.resetPending();
  f.setMode('auto');
  const { id, token } = f.siteDevis('once-cap');
  const stay = { startDate: f.devisRow(id).startDate, endDate: f.devisRow(id).endDate };
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, f.afterWindow()));
  for (let i = 0; i < 12; i += 1) {
    f.request('once-cap@example.fr', { stay, body: { publicToken: token, message: `Question ${i}`, adults: 2 + (i % 2) } });
  }
  await f.withProvider(null, () => f.flush(deps, f.afterWindow() + 60 * f.MINUTE));
  assert.equal(sent.length, 1);
});

test('rule 3, 23: a change before the mail left postpones the window; a change once the entry is gone arms nothing', () => {
  f.resetPending();
  const { id, token } = f.siteDevis('once-early');
  const stay = { startDate: f.devisRow(id).startDate, endDate: f.devisRow(id).endDate };
  f.db.prepare('UPDATE site_quote_mails SET dueAt = ? WHERE reservationId = ?').run(new Date(Date.now() - 5 * f.MINUTE).toISOString(), id);
  f.request('once-early@example.fr', { stay, body: { publicToken: token, adults: 3 } });
  assert.ok(Date.parse(f.entry(id).dueAt) > Date.now() + 14 * f.MINUTE, 'the window starts again');
  f.db.prepare('DELETE FROM site_quote_mails WHERE reservationId = ?').run(id);
  f.request('once-early@example.fr', { stay, body: { publicToken: token, adults: 4 } });
  assert.equal(f.entry(id), null, 'a devis whose entry is gone is never armed again');
});

test('rule 23: a failing delivery is logged failed and given up — not retried, not queued', async () => {
  f.resetPending();
  f.setMode('auto');
  const { id } = f.siteDevis('once-fail');
  const { deps } = f.senderDeps({ failWith: 'smtp down' });
  const base = f.afterWindow();
  await f.withProvider(null, () => f.flush(deps, base));
  assert.equal(f.entry(id), null);
  assert.deepEqual(f.logRows(id).map((r) => r.status), ['failed']);
  const ok = f.senderDeps();
  await f.withProvider(null, () => f.flush(ok.deps, base + 25 * f.MINUTE));
  assert.equal(ok.sent.length, 0);
  assert.equal(f.emailManualQueueModel.has(f.templateId(), id), false);
});

test('rule 23: one automatic quote mail per address in 24 h — the next devis is dropped, not queued, no link minted', async () => {
  f.resetPending();
  f.setMode('auto');
  const first = f.siteDevis('once-cap24').id;
  const provider = f.fakeProvider();
  const { deps, sent } = f.senderDeps();
  await f.withProvider(provider, () => f.flush(deps, f.afterWindow()));
  const second = f.siteDevis('once-cap24').id;
  assert.notEqual(first, second);
  await f.withProvider(provider, () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.filter((m) => m.to === 'once-cap24@example.fr').length, 1, 'one mail for the address');
  assert.equal(provider.calls.length, 1, 'the dropped one minted nothing');
  const droppedId = second;
  assert.deepEqual(f.logRows(droppedId).map((r) => r.errorMessage), ['RECIPIENT_CAP']);
  assert.equal(f.emailManualQueueModel.has(f.templateId(), droppedId), false, 'dropped, not queued');
  assert.equal(f.entry(droppedId), null);

  // 24 h later the address may receive another.
  f.db.prepare("UPDATE email_log SET sentAt = datetime('now', '-25 hours') WHERE status = 'sent' AND recipientEmail = 'once-cap24@example.fr'").run();
  const third = f.siteDevis('once-cap24').id;
  await f.withProvider(null, () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.filter((m) => m.to === 'once-cap24@example.fr').length, 2);
  assert.ok(third);
});

test('rule 23: only a mail that left by SMTP counts toward the address cap — a manual entry for the same address does not', async () => {
  f.resetPending();
  f.setMode('auto');
  const id = f.siteDevis('once-manual').id;
  f.db.prepare("INSERT INTO email_log (templateId, reservationId, sentAt, status, channel, recipientEmail, renderedSubject, renderedBody) VALUES (?, NULL, datetime('now'), 'sent', 'manual', 'once-manual@example.fr', 'x', 'x')").run(f.templateId());
  const { deps, sent } = f.senderDeps();
  await f.withProvider(f.fakeProvider(), () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.filter((m) => m.to === 'once-manual@example.fr').length, 1, 'the automatic mail still leaves');
  assert.ok(f.logRows(id).some((r) => r.status === 'sent'));
});
