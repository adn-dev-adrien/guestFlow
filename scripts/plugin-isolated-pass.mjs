/**
 * The pure parts of `plugin-removal.mjs isolated` (specs/plugins/plugin-removal-resilience.md rule 38): which server test files a
 * branch touches, with which plugins each one is run, and in which time zone (ci-lite-local-proof rule 20). No I/O.
 */
const CODE = /\.(?:js|cjs|mjs)$/;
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

/** The lines `record-declared-plugins.cjs` wrote → file (relative to `serverDir`) → the shipped ids its guards asked for. */
export function declaredPlugins(record, ids) {
  const declared = new Map();
  record.split('\n').filter(Boolean).map((line) => JSON.parse(line)).forEach(([file, asked]) => {
    const rel = file.slice(file.lastIndexOf('/server/src/') + '/server/'.length);
    if (!declared.has(rel)) declared.set(rel, new Set());
    asked.filter((id) => ids.includes(id)).forEach((id) => declared.get(rel).add(id));
  });
  return declared;
}

/**
 * Rule 38: the next runs, one per set of plugins present. A file first runs without the plugins it does not own (a core test with none, a
 * plugin's test with that plugin and its requires); then once more with what its guards asked for in the runs already made, until that set stops
 * growing (`requirePlugins` ends a file at its first missing plugin). `done` holds the runs made (`file|set`) and is filled here.
 */
export function nextGroups({ files, ids, requires, declared, done }) {
  const groups = new Map();
  files.forEach((file) => {
    const own = (OWNER.exec(file) || [])[1];
    const base = own && ids.includes(own) ? [own] : [];
    const first = `${file}|${requiresClosure(base, requires).join(',')}`;
    const plugins = requiresClosure(done.has(first) ? [...base, ...(declared.get(file) || [])] : base, requires);
    const key = plugins.join(',');
    if (done.has(`${file}|${key}`)) return;
    done.add(`${file}|${key}`);
    if (!groups.has(key)) groups.set(key, { plugins, files: [] });
    groups.get(key).files.push(file);
  });
  return [...groups.values()];
}

/**
 * Rule 20 of ci-lite-local-proof: a zone whose date differs from Paris's at `now`. Paris before noon is at most UTC+2, so
 * Pago_Pago (UTC-11) is still on the day before; from noon, Kiritimati (UTC+14) is already on the next one.
 */
export function otherDayZone(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now));
  return hour < 12 ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati';
}
