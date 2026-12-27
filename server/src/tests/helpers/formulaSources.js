// specs/pricing/pricing-components.md §3 rule 66 — the application sources the formula guards judge: hand-written `.js` under
// `server/src`, never tests, dependencies or a build output (`dist`: a minified bundle carries React and the guest app's own
// colour maths, which a guard would read as a copy of a formula).
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', '..');
const SKIPPED = new Set(['tests', 'node_modules', '__tests__', 'dist']);

function sources(dir = SRC, out = {}, root = dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) sources(full, out, root);
    } else if (entry.name.endsWith('.js')) out[path.relative(root, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
  }
  return out;
}

const CLIENT_SRC = path.join(SRC, '..', '..', 'client', 'src');

/** The hand-written `.js` / `.jsx` of `client/src`, keyed `client/src/<path>`; never a test, a dependency or a build output. */
function clientSources(dir = CLIENT_SRC, out = {}, root = CLIENT_SRC) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) clientSources(full, out, root);
    } else if (/\.jsx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) out[`client/src/${path.relative(root, full).split(path.sep).join('/')}`] = fs.readFileSync(full, 'utf8');
  }
  return out;
}

module.exports = { sources, clientSources };
