/**
 * specs/gift-vouchers/gift-voucher-campaigns.md rules 16 and 63 — the nordic bath vouchers come before the stay, in the
 * chooser and in the switcher, from one shared order. Static checks on the plugin sources: the block cannot run here.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const view = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking', 'blocks', 'gift-voucher', 'view.js'), 'utf8');

test('rule 16 — the kinds are ordered resource first, then lodging', () => {
  assert.match(view, /var KIND_ORDER = \[\['resource', 'gvKindResource'\], \['lodging', 'gvKindLodging'\]\];/);
});

test('rules 16 and 63 — the chooser and the switcher both walk that one order', () => {
  assert.strictEqual(view.match(/KIND_ORDER\.forEach\(function \(group\)/g).length, 2);
  assert.doesNotMatch(view, /\['lodging', 'resource'\]|\[\['lodging', 'gvKindLodging'\]/);
});
