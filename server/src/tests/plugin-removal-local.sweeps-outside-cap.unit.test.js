const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// specs/plugins/plugin-removal-resilience.md rule 36 (amended 2026-12-26) — the two sweep shards are one waiting Playwright
// worker each: they start at once, outside the `--jobs` cap, so the cells keep all the slots.
const script = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'scripts', 'plugin-removal.mjs'), 'utf8');

test('rule 36: `all` starts the sweeps outside the --jobs workers', () => {
  assert.match(script, /const sweeps = queue\.filter\(\(j\) => j\.args\[0\] === 'sweep'\)/);
  assert.match(script, /sweeps\.forEach\(\(j\) => queue\.splice\(queue\.indexOf\(j\), 1\)\)/);
  assert.match(script, /Promise\.all\(\[\.\.\.sweeps\.map\(runOne\), \.\.\.Array\.from\(\{ length: concurrency \}, worker\)\]\)/);
});
