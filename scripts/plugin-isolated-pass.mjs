/**
 * The pure parts of `plugin-removal.mjs isolated` (specs/plugins/plugin-removal-resilience.md rule 38): which server test files a
 * branch touches, with which plugins each one is run, and in which time zone (ci-lite-local-proof rule 20). No I/O.
 */
import { stripComments } from './plugin-removal-selection.mjs';

const CODE = /\.(?:js|cjs|mjs)$/;
const GUARD = /(?:requirePlugins|skipWithout|missingPlugins)\(\[([^\]]*)\]/g;
const OWNER = /^src\/plugins\/([^/]+)\//;

/**
 * Rule 38: the test files (paths relative to `server/`) the branch adds or modifies, plus those whose fixtures hold a touched file.
 * `closureOf(file)` → the repo-relative paths of the fixtures the file loads; it is only asked when a non-test code file changed.
 */
export function touchedServerTests({ changed, tests, closureOf }) {
  const set = new Set(changed);
  const direct = tests.filter((f) => set.has(`server/${f}`));
  const fixtureTouched = changed.some((f) => CODE.test(f) && !f.endsWith('.test.js'));
  const viaFixture = fixtureTouched ? tests.filter((f) => !direct.includes(f) && closureOf(f).some((c) => set.has(c))) : [];
  return [...direct, ...viaFixture].sort();
}

/** `ids` and everything they `require`, transitively, sorted. `requires` maps an id to the ids its manifest requires. */
export function requiresClosure(ids, requires) {
  const set = new Set(ids);
  set.forEach((id) => (requires[id] || []).forEach((r) => set.add(r)));
  return [...set].sort();
}

/** The shipped plugin ids a test names in a literal `requirePlugins`/`skipWithout`/`missingPlugins` list (comments ignored). */
export function declaredPlugins(source, ids) {
  const found = [...stripComments(source).matchAll(GUARD)].flatMap((m) => [...m[1].matchAll(/['"]([a-z-]+)['"]/g)].map((x) => x[1]));
  return [...new Set(found.filter((id) => ids.includes(id)))].sort();
}

/**
 * Rule 38 (a)(b)(c): the runs, one per set of plugins present. A core test runs with none, a plugin's test with that plugin and its requires,
 * and a file declaring plugins once more with what it declares (plus its own), unless that is the set it already ran with.
 * `declaredOf(file)` → the ids it declares.
 */
export function isolatedGroups({ files, ids, requires, declaredOf }) {
  const groups = new Map();
  const add = (plugins, phase, file) => {
    const key = plugins.join(',');
    if (!groups.has(key)) groups.set(key, { plugins, phases: new Set(), files: new Set() });
    groups.get(key).phases.add(phase);
    groups.get(key).files.add(file);
  };
  files.forEach((file) => {
    const own = (OWNER.exec(file) || [])[1];
    const base = own && ids.includes(own) ? requiresClosure([own], requires) : [];
    add(base, base.length ? 'plugin' : 'core', file);
    const declared = declaredOf(file);
    const set = declared.length ? requiresClosure([...declared, ...base], requires) : base;
    if (set.join() !== base.join()) add(set, 'declared', file);
  });
  return [...groups.values()]
    .map((g) => ({ plugins: g.plugins, phases: [...g.phases].sort(), files: [...g.files].sort() }))
    .sort((a, b) => a.plugins.length - b.plugins.length || a.plugins.join().localeCompare(b.plugins.join()));
}

/**
 * Rule 20 of ci-lite-local-proof: a zone whose date differs from Paris's at `now`. Paris before noon is at most UTC+2, so
 * Pago_Pago (UTC-11) is still on the day before; from noon, Kiritimati (UTC+14) is already on the next one.
 */
export function otherDayZone(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now));
  return hour < 12 ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati';
}
