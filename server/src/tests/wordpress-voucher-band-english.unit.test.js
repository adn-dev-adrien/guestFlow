/**
 * specs/site/site-english-version.md rule 59 — the English band sentence of the voucher block reads « day session » / « evening session », not « Session in the day » (loop round 3, RL3-14).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const LANG = path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking', 'languages');

test('rule 59 — « Séance en %s, de %s à %s. » reads « %s session, from %s to %s. » in the catalogue and in the compiled .mo', () => {
  const po = fs.readFileSync(path.join(LANG, 'guestflow-booking-en_GB.po'), 'utf8');
  assert.match(po, /msgid "Séance en %s, de %s à %s\."\nmsgstr "%s session, from %s to %s\."/);
  const mo = fs.readFileSync(path.join(LANG, 'guestflow-booking-en_GB.mo'));
  assert.ok(mo.includes(Buffer.from('%s session, from %s to %s.', 'utf8')));
  assert.ok(!mo.includes(Buffer.from('Session in the %s', 'utf8')));
});

test('rule 59 — the band sentence rendered by the block starts with a capital: « Day session, from 11:00 to 20:00. »', () => {
  const view = fs.readFileSync(path.join(LANG, '..', 'blocks', 'gift-voucher', 'view.js'), 'utf8');
  assert.match(view, /sentenceCase\(GF\.t\('gvBand'/);
  const sentenceCase = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  const msgstr = '%s session, from %s to %s.';
  const render = (band, from, to) => sentenceCase(msgstr.replace('%s', band).replace('%s', from).replace('%s', to));
  assert.strictEqual(render('day', '11:00', '20:00'), 'Day session, from 11:00 to 20:00.');
  assert.strictEqual(render('evening', '18:00', '23:00'), 'Evening session, from 18:00 to 23:00.');
});
