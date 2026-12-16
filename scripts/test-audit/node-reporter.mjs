/**
 * `node --test` reporter of the test redundancy audit (specs/tech/test-redundancy-audit.md rule 2): one line per
 * test file with its leaf tests, outcomes and duration. Written to `--test-reporter-destination`.
 */
export default async function* auditReporter(source) {
  const files = new Map();
  const of = (f) => {
    if (!files.has(f)) files.set(f, { file: f, tests: 0, passed: 0, failed: 0, skipped: 0, ms: 0 });
    return files.get(f);
  };
  for await (const event of source) {
    const d = event.data || {};
    if (!d.file || (event.type !== 'test:pass' && event.type !== 'test:fail')) continue;
    const f = of(d.file);
    if (d.nesting === 0) f.ms += Number(d.details?.duration_ms) || 0;
    if (d.details?.type === 'suite') continue;
    if (d.name === d.file || d.file.endsWith(`/${d.name}`)) {
      // The file itself failed (a failing `after` hook, an exception after its tests): its coverage is partial, whatever its tests say.
      if (event.type === 'test:fail') f.failed += 1;
      continue;
    }
    f.tests += 1;
    if (d.skip || d.todo) f.skipped += 1;
    else if (event.type === 'test:fail') f.failed += 1;
    else f.passed += 1;
  }
  for (const f of files.values()) yield `${JSON.stringify(f)}\n`;
}
