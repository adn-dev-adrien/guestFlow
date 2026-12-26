// specs/payments/payment-link-lifecycle.md rule 30 and specs/site/wordpress-plugin.md rule 34 — the return page's
// `expired` message exists in French and in English, in the catalogue and in the compiled .mo the site
// loads, and ships in plugin 1.19.0 and every later version. The browser behaviour is pinned by the client suite
// wordpress-booking-view.payment-expired. The wording and the « Reprendre ma réservation » button come from
// specs/site/payment-failure-fallback.md rule 15.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel));

const FR = 'Ce lien de paiement a expiré. Votre demande est toujours là : la renvoyer ou réessayer le paiement.';
const EN = 'This payment link has expired. Your request is still there: send it again or try the payment again.';

test('rule 30 — the expiry message is localized under the key the view reads', () => {
  const blocks = read('includes/class-gf-blocks.php').toString('utf8');
  assert.ok(blocks.includes(`'paymentExpired'  => __('${FR}', 'guestflow-booking')`));
  assert.match(require('./helpers/wordpressBookingSource').bookingViewSource(), /d\.status === 'expired'[\s\S]{0,200}GF\.t\('paymentExpired'\)[\s\S]{0,700}return true;/);
});

test('rule 30 — the English translation is in the catalogue and in the compiled .mo', () => {
  const po = read('languages/guestflow-booking-en_GB.po').toString('utf8');
  assert.ok(po.includes(`msgid "${FR}"\nmsgstr "${EN}"`));
  const mo = read('languages/guestflow-booking-en_GB.mo');
  assert.ok(mo.includes(Buffer.from(FR, 'utf8')), 'msgid compiled');
  assert.ok(mo.includes(Buffer.from(EN, 'utf8')), 'msgstr compiled');
});

test('rule 30 — the plugin that understands `expired` is 1.19.0 or later, the same version everywhere it names it', () => {
  // Later releases (1.19.1, specs/site/wordpress-plugin.md rule 36) keep the behaviour: the floor is what this rule pins.
  const php = read('guestflow-booking.php').toString('utf8');
  const readme = read('readme.txt').toString('utf8');
  const header = (php.match(/\* Version:\s+(\d+\.\d+\.\d+)\b/) || [])[1];
  assert.ok(header, 'plugin header names a version');
  assert.match(php, new RegExp(`define\\('GF_BOOKING_VERSION', '${header.replace(/\./g, '\\.')}'\\)`));
  assert.match(readme, new RegExp(`^Stable tag: ${header.replace(/\./g, '\\.')}$`, 'm'));
  const [major, minor] = header.split('.').map(Number);
  assert.ok(major > 1 || (major === 1 && minor >= 19), `${header} is at least 1.19.0`);
  assert.match(readme, /= 1\.19\.0 =\n\* Page de retour du paiement : quand le lien de paiement a expiré/);
});
