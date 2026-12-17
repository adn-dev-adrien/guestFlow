const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { rotateBackups, listBackups } = require('../db/dbBackup');

// specs/hosting/self-update-and-releases.md §3.D rule 26: order by timestamp, not by version string.
function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-rot-'));
  const names = [5, 6, 7, 8, 9, 10].map((n) => `guestflow-pre-v4.30.${n}-202612${String(10 + n).padStart(2, '0')}-120000.db`);
  for (const n of names) fs.writeFileSync(path.join(dir, n), 'x');
  return { dir, names };
}

test('rotation keeps the newest backup even when its version sorts lowest', () => {
  const { dir, names } = seed();
  const deleted = rotateBackups(dir, 5);
  assert.deepEqual(deleted, [names[0]]);
  assert.ok(fs.existsSync(path.join(dir, names[5])));
});

test('listBackups is newest first', () => {
  const { dir, names } = seed();
  assert.deepEqual(listBackups(dir).map((b) => b.name), [...names].reverse());
});
