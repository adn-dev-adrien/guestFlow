/**
 * Loop dec3, slice site — the connector's static guards (PHP and browser JS never execute here, see wordpress-plugin-booking-friction.unit.test.js)
 * and the server's English headings. Specs: wp-booking-widget-redesign rule 34, wordpress-plugin rule 37, site-english-version rule 60.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const PLUGIN = path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking');
const read = (...p) => fs.readFileSync(path.join(PLUGIN, ...p), 'utf8');

function renderChipsBody() {
  const view = read('blocks', 'booking', 'view.js');
  const start = view.indexOf('function renderChips');
  assert.ok(start >= 0, 'renderChips exists');
  return view.slice(start, view.indexOf('\n    function ', start + 10));
}

test('wp-booking-widget-redesign rule 34 — renderChips holds no scrollIntoView and scrolls the strip itself', () => {
  const body = renderChipsBody();
  assert.ok(!/scrollIntoView/.test(body), 'no ancestor may scroll');
  assert.match(body, /calChips\.scrollLeft\s*=\s*on\.offsetLeft - \(calChips\.clientWidth - on\.offsetWidth\) \/ 2/);
});

test('wordpress-plugin rule 37 — GF.api answers a stale nonce with the expired-page sentence, translated', () => {
  const runtime = read('assets', 'runtime.js');
  assert.match(runtime, /r\.status === 403 && j && j\.code === 'rest_cookie_invalid_nonce'/);
  assert.match(runtime, /GF\.t\('pageExpired'\)/);
  const blocks = read('includes', 'class-gf-blocks.php');
  assert.match(blocks, /'pageExpired'\s*=>\s*__\('La page a expiré\. Rechargez-la, votre saisie est conservée\.'/);
  const po = read('languages', 'guestflow-booking-en_GB.po');
  assert.match(po, /msgid "La page a expiré\. Rechargez-la, votre saisie est conservée\."\nmsgstr "[^"]+"/);
});

test('site-english-version rule 60 — the bath bar says nothing above « Choisir un créneau » before a slot is picked', () => {
  assert.ok(!/sbPickSlotBar/.test(read('blocks', 'session-booking', 'view.js')));
  assert.ok(!/sbPickSlotBar/.test(read('includes', 'class-gf-blocks.php')));
  assert.ok(!/msgid "Choisissez un créneau"/.test(read('languages', 'guestflow-booking-en_GB.po')));
});

test('site-english-version rule 60 — add-on headings (list and groups) read in the catalogue English, grouping untouched', { skip: skipWithout(['hourly-resources']) }, () => {
  const texts = optionalPlugin(() => require('../plugins/hourly-resources/publicTextsEn'));
  if (!texts) return;
  const names = { category: (fr) => (fr === 'Boissons' ? 'Drinks' : fr), optionTitle: (id, fr) => fr, resourceName: (id, fr) => fr };
  const data = [{ addOns: [{ articleRef: 'option:1', label: 'Thé', category: 'Boissons' }], addOnGroups: [{ category: 'Boissons', articleRefs: ['option:1'] }] }];
  const en = texts.localize(data, 'en', names)[0];
  assert.strictEqual(en.addOns[0].category, 'Drinks');
  assert.strictEqual(en.addOnGroups[0].category, 'Drinks');
  assert.strictEqual(texts.localize(data, 'fr', names)[0].addOns[0].category, 'Boissons');
});

test('site-english-version rule 60 — the prepaid kind label of the quote is said in the page language', { skip: skipWithout(['website-booking']) }, () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'website-booking', 'controllers', 'publicQuoteController.js'), 'utf8');
  assert.match(src, /PREPAID_LABEL_EN = \{ 'Bon cadeau': 'Gift voucher' \}/);
  assert.match(src, /lang === 'en' \? \(PREPAID_LABEL_EN\[source\.label\] \|\| source\.label\) : source\.label/);
});
