/**
 * specs/site/site-welcome-badges-groups-contact.md rule 24: the « guests » refusal covers both bounds (1..99),
 * and the name refusal names the dot it accepts. The WordPress form carries the same sentence, translated by the .po.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { labels } = require('../domains/catalogue/utils/publicLabels');

const WP = path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking');

test('rule 24: guests sentence is true above 99 as well (FR + EN)', () => {
  assert.strictEqual(labels('fr').contactErrors.guests, 'Entre 1 et 99 personnes.');
  assert.strictEqual(labels('en').contactErrors.guests, 'Between 1 and 99 people.');
});

test('rule 24: nameInvalid lists the dot the server accepts (FR + EN)', () => {
  assert.match(labels('fr').contactErrors.nameInvalid, /points/);
  assert.match(labels('en').contactErrors.nameInvalid, /dots/);
});

test('rule 24: the site string and its translation carry the same wording', () => {
  assert.match(fs.readFileSync(path.join(WP, 'includes', 'class-gf-blocks.php'), 'utf8'), /'contactErrGuests' => __\('Entre 1 et 99 personnes\.'/);
  const po = fs.readFileSync(path.join(WP, 'languages', 'guestflow-booking-en_GB.po'), 'utf8');
  assert.ok(po.includes('msgid "Entre 1 et 99 personnes."\nmsgstr "Between 1 and 99 people."'));
  assert.ok(!po.includes('au moins une personne'));
  assert.ok(fs.readFileSync(path.join(WP, 'languages', 'guestflow-booking-en_GB.mo')).includes('Between 1 and 99 people.'));
});
