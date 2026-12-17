// specs/emails/guest-email-texts-made-simple.md rule 43 amendment (loop R2, RR2-6) — an email whose send mode the
// operator cannot change is shown with its fixed mode and a sentence, never offered a switch that does nothing
// or is always refused: the 7 emails that ask for money and the cancellation notice. Rule 44 of
// specs/payments/payment-schedule-and-cancellation.md (« shown, not offered »).
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildController } = require('../domains/emails/controllers/emailTemplatesController');
const { PAYMENT_STABLE_KEYS } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } });

function setup() {
  const keys = [...PAYMENT_STABLE_KEYS, 'cancellation_notice', 'arrival_reminder_7d'];
  const rows = keys.map((stableKey, i) => ({ id: i + 1, stableKey, name: stableKey, subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1 }));
  const model = {
    list: () => rows,
    findById: (id) => rows.find((r) => r.id === Number(id)),
    update: (id, p) => { const r = rows.find((x) => x.id === Number(id)); for (const k of Object.keys(p)) if (p[k] !== undefined) r[k] = p[k]; return r; },
  };
  const ctl = buildController(model, { read: () => ({}), upsert: () => {} }, { isLive: () => true, editorTokens: () => ({ variables: [], conditions: [] }) });
  return { ctl, rows };
}

test('rule 43 — the seven payment emails and the cancellation notice are listed with a fixed mode and a hint', () => {
  const { ctl } = setup();
  const r = res();
  ctl.list({ query: {} }, r);
  for (const key of PAYMENT_STABLE_KEYS) {
    const row = r.body.find((t) => t.stableKey === key);
    assert.equal(row.sendModeLocked, true, key);
    assert.equal(row.sendModeLabel, 'Manuel (demande d’argent)');
    assert.equal(row.sendModeHint, 'Part sur ma validation, jamais seul.');
  }
  const cancel = r.body.find((t) => t.stableKey === 'cancellation_notice');
  assert.equal(cancel.sendModeLocked, true);
  assert.equal(cancel.sendModeLabel, 'Sur ma confirmation');
  assert.match(cancel.sendModeHint, /prévenir le client/);
  const other = r.body.find((t) => t.stableKey === 'arrival_reminder_7d');
  assert.equal(other.sendModeLocked, undefined);
});

test('rule 43 — a cancellation notice mode change is refused with its own message; the same mode saves', () => {
  const { ctl, rows } = setup();
  const cancel = rows.find((t) => t.stableKey === 'cancellation_notice');
  const refused = res();
  ctl.update({ params: { id: cancel.id }, body: { sendMode: 'auto' } }, refused);
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.body.error, 'SEND_MODE_LOCKED');
  assert.match(refused.body.message, /prévenir le client/);
  assert.doesNotMatch(refused.body.message, /dates sont prises/);
  assert.equal(cancel.sendMode, 'manual');
  const ok = res();
  ctl.update({ params: { id: cancel.id }, body: { subject: 'Nouveau', sendMode: 'manual' } }, ok);
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
});

// Loop 2 r4, emails-e2 — rule 43 (list of locked modes), stay-confirmation-calendar-invitation rule 10, guest-app-link-email rule 1:
// the emails that leave only on an operator act are shown with a fixed mode, never offered « Envoi automatique… ».
test('rule 43 — the session cancellation notice, the app link and the invoice are locked; PUT auto answers 409 SEND_MODE_LOCKED', () => {
  const rows = ['session_cancellation_notice', 'guest_app_link', 'outside_invoice'].map((stableKey, i) => ({ id: i + 1, stableKey, name: stableKey, subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1 }));
  const model = {
    list: () => rows,
    findById: (id) => rows.find((r) => r.id === Number(id)),
    update: (id, p) => { const r = rows.find((x) => x.id === Number(id)); for (const k of Object.keys(p)) if (p[k] !== undefined) r[k] = p[k]; return r; },
  };
  const ctl = buildController(model, { read: () => ({}), upsert: () => {} }, { isLive: () => true, editorTokens: () => ({ variables: [], conditions: [] }) });
  const listed = res();
  ctl.list({ query: {} }, listed);
  const labels = { session_cancellation_notice: 'Sur ma confirmation', guest_app_link: 'Manuel', outside_invoice: 'Manuel' };
  for (const row of rows) {
    const shown = listed.body.find((t) => t.stableKey === row.stableKey);
    assert.equal(shown.sendModeLocked, true, row.stableKey);
    assert.equal(shown.sendModeLabel, labels[row.stableKey]);
    const refused = res();
    ctl.update({ params: { id: row.id }, body: { sendMode: 'auto' } }, refused);
    assert.equal(refused.statusCode, 409, row.stableKey);
    assert.equal(refused.body.error, 'SEND_MODE_LOCKED');
    assert.equal(row.sendMode, 'manual');
    const ok = res();
    ctl.update({ params: { id: row.id }, body: { subject: 'Nouveau', sendMode: 'manual' } }, ok);
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  }
});

test('rule 43 — a locked operator-act email stored « auto » before the lock can be put back to « manual », and only to that', () => {
  const rows = ['session_cancellation_notice', 'guest_app_link', 'outside_invoice'].map((stableKey, i) => ({ id: i + 1, stableKey, name: stableKey, subject: 'S', body: 'B', dayOffset: 0, sendMode: 'auto', enabled: 1 }));
  const model = {
    list: () => rows,
    findById: (id) => rows.find((r) => r.id === Number(id)),
    update: (id, p) => { const r = rows.find((x) => x.id === Number(id)); for (const k of Object.keys(p)) if (p[k] !== undefined) r[k] = p[k]; return r; },
  };
  const ctl = buildController(model, { read: () => ({}), upsert: () => {} }, { isLive: () => true, editorTokens: () => ({ variables: [], conditions: [] }) });
  for (const row of rows) {
    const back = res();
    ctl.update({ params: { id: row.id }, body: { sendMode: 'manual' } }, back);
    assert.equal(back.statusCode, 200, row.stableKey);
    assert.equal(row.sendMode, 'manual');
    const again = res();
    ctl.update({ params: { id: row.id }, body: { sendMode: 'auto' } }, again);
    assert.equal(again.statusCode, 409, row.stableKey);
  }
});
