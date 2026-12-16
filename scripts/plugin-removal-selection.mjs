/**
 * Which server test files a removal cell runs (specs/plugins/plugin-removal-resilience.md rule 33). A test can only change
 * verdict once plugin P is gone if it reaches P, so a cell runs the files of the server suite that match at least one of:
 *
 *   (a) it names a removed plugin: the id as a whole token, one of its route prefixes, one of the tables of its erasure
 *       declaration;
 *   (b) it belongs to a plugin that requires a removed plugin, transitively (the plugin's whole test folder);
 *   (c) it reads the plugin set generically: one of `GENERIC_PLUGIN_TOKENS`, the list the static guard of rules 3, 4, 18, 19,
 *       25, 27, 31, 32 is built from.
 *
 * The files of the removed plugins themselves are not run (their folders are gone). `selectTests` is pure on a tree, a removed
 * set and the footprints (`routes <id>` output) read before the removal; `testCommand` turns the selection into the package's own
 * `npm test` command line, so the preload, the shard-free runner and the reporters are exactly those of the full run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
/** The tokens of criterion (c): one list, imported by the static guard as well. */
export const { GENERIC_PLUGIN_TOKENS } = require('./plugin-removal-tokens.cjs');

const TEST_GLOBS = ['"src/tests/**/*.test.js"', '"src/plugins/**/tests/*.test.js"'];
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wholeToken = (word) => new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(word)}(?![A-Za-z0-9_-])`);

/** → the test files of the server suite, as paths relative to `server/` (what `npm test`'s two globs match). */
export function serverTestFiles(root) {
  const base = path.join(root, 'server');
  const out = [];
  const walk = (dir, inTests) => {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(full, inTests || entry.name === 'tests');
      } else if (entry.name.endsWith('.test.js') && (inTests || dir.endsWith(`${path.sep}tests`))) {
        out.push(path.relative(base, full).split(path.sep).join('/'));
      }
    });
  };
  walk(path.join(base, 'src', 'tests'), true);
  const plugins = path.join(base, 'src', 'plugins');
  fs.readdirSync(plugins, { withFileTypes: true }).filter((d) => d.isDirectory()).forEach((d) => {
    const walkPlugin = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (!entry.isDirectory()) return;
      if (entry.name === 'tests') {
        fs.readdirSync(full, { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.test.js'))
          .forEach((f) => out.push(path.relative(base, path.join(full, f.name)).split(path.sep).join('/')));
      } else if (entry.name !== 'node_modules') walkPlugin(full);
    });
    walkPlugin(path.join(plugins, d.name));
  });
  return [...new Set(out)].sort();
}

/**
 * A route as the pattern a test writes it with: `:param` segments and template holes match anything without a quote or a space, and the
 * route ends where a path segment would go on (so `/api/laundry` is not `/api/laundryx`). A mount is a prefix, a route is exact.
 */
export function routePattern(route) {
  const body = route.split('/').map((segment) => (segment.startsWith(':') ? '[^\'"`\\s/]+' : escapeRe(segment))).join('/');
  return new RegExp(`${body}(?![A-Za-z0-9_-])`);
}

/** → the ids of `candidates` whose manifest requires something in `removed`, transitively (criterion (b)). */
export function dependantsOf(root, removed, candidates) {
  const requires = Object.fromEntries(candidates.map((id) => [
    id, (JSON.parse(fs.readFileSync(path.join(root, 'server', 'src', 'plugins', id, 'manifest.json'), 'utf8')).requires || []).map((r) => r.id),
  ]));
  const set = new Set(removed);
  const found = [];
  for (let grew = true; grew;) {
    grew = false;
    candidates.filter((id) => !set.has(id) && requires[id].some((r) => set.has(r))).forEach((id) => { set.add(id); found.push(id); grew = true; });
  }
  return found.sort();
}

/**
 * @param {string} root the tree the suite runs in
 * @param {string[]} removed the plugin ids taken out, `requires` cascade included
 * @param {Record<string, {mounts: string[], routes: string[], webhooks: string[], tables: string[]}>} footprints `routes <id>` of each removed id
 * @returns {{ file: string, criteria: string[] }[]} the files to run, with what selected each
 */
export function selectTests(root, removed, footprints) {
  const pluginsDir = path.join(root, 'server', 'src', 'plugins');
  const survivors = fs.readdirSync(pluginsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(pluginsDir, d.name, 'manifest.json')) && !removed.includes(d.name)).map((d) => d.name);
  const dependants = dependantsOf(root, removed, survivors);

  const matchers = [];
  removed.forEach((id) => {
    matchers.push({ label: `names ${id}`, test: wholeToken(id) });
    const fp = footprints[id] || {};
    const prefixes = [...new Set([...(fp.mounts || []), ...(fp.routes || []), ...(fp.webhooks || [])])].filter((p) => p.split('/').filter(Boolean).length >= 2);
    prefixes.forEach((p) => matchers.push({ label: `${id} route ${p}`, test: routePattern(p) }));
    (fp.tables || []).forEach((t) => matchers.push({ label: `${id} table ${t}`, test: wholeToken(t) }));
  });
  GENERIC_PLUGIN_TOKENS.forEach((re) => matchers.push({ label: `reads the plugin set (${re.source.replace(/\\b/g, '')})`, test: re, generic: true }));

  const selected = [];
  serverTestFiles(root).forEach((file) => {
    const owner = (/^src\/plugins\/([^/]+)\//.exec(file) || [])[1];
    if (owner && removed.includes(owner)) return;
    const criteria = [];
    if (owner && dependants.includes(owner)) criteria.push(`folder of ${owner}, which requires a removed plugin`);
    const source = fs.readFileSync(path.join(root, 'server', file), 'utf8');
    const generic = matchers.filter((m) => m.generic && m.test.test(source));
    matchers.filter((m) => !m.generic && m.test.test(source)).forEach((m) => criteria.push(m.label));
    if (generic.length) criteria.push(generic[0].label + (generic.length > 1 ? ` +${generic.length - 1}` : ''));
    if (criteria.length) selected.push({ file, criteria });
  });
  return selected;
}

/** → `npm --prefix server test`'s own command line with the two globs replaced by the selected files (same preload, reporters, concurrency). */
export function testCommand(serverPackageJson, files) {
  const script = serverPackageJson.scripts?.test || '';
  const tail = TEST_GLOBS.join(' ');
  if (!script.startsWith('node --test ') || !script.endsWith(tail)) throw new Error('the `test` script of server/package.json no longer ends with the two test globs');
  return `${script.slice(0, -tail.length)}${files.map((f) => `"${f}"`).join(' ')}`;
}
