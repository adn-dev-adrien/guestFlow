/**
 * specs/tech/owner-read-views.md rule 17 item 9 — the devis domain publishes no view: its two tables (the payment events of the home and the
 * retired quote numbers) are read by nobody outside it (the boot step that seeds the number counter reads the table, rule 7).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// owner-read-views rule 3: a column — and so a table — no foreign reader uses is not published.
test('the devis publish no read view', () => {
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'domains', 'devis', 'models', 'readViews.js')), false);
});

// owner-read-views rule 5
test('nothing outside the {d} domain names a devis table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const pattern = /\b(FROM|JOIN)\s+(devis_payment_events|devis_number_retired)\b/;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', '__tests__', 'devis', 'migrations'].includes(entry.name)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  walk(path.join(root, 'db'));
  assert.deepEqual(offenders, []);
});
