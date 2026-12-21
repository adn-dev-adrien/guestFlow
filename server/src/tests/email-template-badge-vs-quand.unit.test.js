// specs/emails/guest-email-texts-made-simple.md rule 43 (amended 2026-12-10, loop 2 round 3, emails-d2) — on E-mails › Modèles the badge says the MODE only, the « Quand » says the moment:
// no row's badge label repeats the words of its own « Quand » (« À l’annulation » twice, « réservation en ligne » twice).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildController } = require('../domains/emails/controllers/emailTemplatesController');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } });
// « demande » is left out: « Manuel (demande d’argent) » names WHAT the mail asks (money), « À la demande » WHEN it leaves.
const words = (text) => String(text).toLowerCase().replace(/[’']/g, ' ').split(/[^a-zà-ÿ]+/).filter((word) => word.length > 3 && word !== 'demande');

function listed() {
  const rows = DEFAULT_TEMPLATES.map((t, i) => ({ id: i + 1, name: t.name || t.stableKey, subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1, anchor: 'start', ...t }));
  const model = { list: () => rows, findById: (id) => rows.find((r) => r.id === Number(id)), update: () => null };
  const controller = buildController(model, { read: () => ({}), upsert: () => {} }, { isLive: () => true, editorTokens: () => ({ variables: [], conditions: [] }) });
  const out = res();
  controller.list({ query: {} }, out);
  return out.body;
}

test('rule 43 — the badge of a locked mode never repeats the words of its « Quand »', () => {
  const rows = listed().filter((row) => row.sendModeLocked);
  assert.ok(rows.length >= 10, `${rows.length} locked rows`);
  for (const row of rows) {
    const quand = new Set(words(row.when && row.when.label));
    const repeated = words(row.sendModeLabel).filter((word) => quand.has(word));
    assert.deepEqual(repeated, [], `${row.stableKey}: badge « ${row.sendModeLabel} » repeats its Quand « ${row.when && row.when.label} »`);
  }
});

test('rule 43 — the cancellation notice reads « Sur ma confirmation », the three automatic outside e-mails « Automatique »', () => {
  const by = (key) => listed().find((row) => row.stableKey === key);
  assert.equal(by('cancellation_notice').sendModeLabel, 'Sur ma confirmation');
  for (const key of ['session_booking_confirmation', 'voucher_use_confirmation', 'voucher_receipt']) assert.equal(by(key).sendModeLabel, 'Automatique', key);
});
