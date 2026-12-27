#!/usr/bin/env node
/**
 * Patterns an E2E test may not use (specs/tech/test-suite-diet.md rule 9).
 *
 *   node scripts/check-e2e-patterns.mjs        # exit 1, with file:line and the pattern, when a tracked e2e/**\/*.js holds one
 *
 * A sleep, a wheel gesture, a measured box or computed style, a literal count of ten or more, and a screenshot written outside
 * `test-results/` are what the suite's flakes and its 2026-12-21 Monday red were made of: the test waits for the runner's speed,
 * the viewport or the day's data instead of for what the user sees.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The suite and what it imports; `e2e/perf/` measures pages on purpose and is not a test. */
const SCOPE = /^e2e\/(?:specs|fixtures|bare|prod)\/.+\.[cm]?js$/;

const SIMPLE = [
  ['waitForTimeout', /\bwaitForTimeout\(/g],
  ['mouse.wheel', /\bmouse\.wheel\(/g],
  ['boundingBox', /\bboundingBox\(/g],
  ['getBoundingClientRect', /\bgetBoundingClientRect\b/g],
  ['toHaveCSS', /\btoHaveCSS\(/g],
  ['sleep via setTimeout', /new Promise\([^)]*setTimeout/g],
];
/** `screenshot({ path })` — the short form names a variable, never a literal under test-results/. */
const SCREENSHOT_SHORT = /\bscreenshot\(\s*\{[^}]*\bpath\s*[,}]/g;
const SCREENSHOT = /\bscreenshot\(\s*\{[^}]*?\bpath\s*:\s*([^,}\n]*)/g;
const COUNT = /\btoHaveCount\(\s*(\d+)\s*\)/g;

/** `[{ file, line, pattern }]` for every refused pattern in `source` (comment lines are not read). */
export function findRefusedPatterns(source, file = '<source>') {
  const code = source.split('\n').map((l) => (/^\s*(?:\/\/|\*|\/\*)/.test(l) ? ' '.repeat(l.length) : l)).join('\n');
  const lineOf = (index) => code.slice(0, index).split('\n').length;
  const hits = [];
  for (const [pattern, re] of SIMPLE) for (const m of code.matchAll(re)) hits.push({ file, line: lineOf(m.index), pattern });
  for (const m of code.matchAll(COUNT)) if (Number(m[1]) >= 10) hits.push({ file, line: lineOf(m.index), pattern: `toHaveCount(${m[1]}) — a count of 10 or more comes from the API` });
  for (const m of code.matchAll(SCREENSHOT)) if (!/^['"`]test-results\//.test(m[1].trim()) && !/\.outputPath\(/.test(m[1])) hits.push({ file, line: lineOf(m.index), pattern: 'screenshot path outside test-results/' });
  for (const m of code.matchAll(SCREENSHOT_SHORT)) hits.push({ file, line: lineOf(m.index), pattern: 'screenshot path outside test-results/' });
  return hits.sort((a, b) => a.line - b.line);
}

export function main() {
  const files = execFileSync('git', ['ls-files', '-z', 'e2e'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter((f) => f && SCOPE.test(f) && fs.existsSync(path.join(ROOT, f)));
  const found = files.flatMap((f) => findRefusedPatterns(fs.readFileSync(path.join(ROOT, f), 'utf8'), f));
  if (!found.length) { console.log(`e2e patterns: ${files.length} E2E files read, none uses a refused pattern.`); return 0; }
  console.error(`Un test E2E utilise un motif refusé (test-suite-diet rule 9) :\n  ${found.map((h) => `${h.file}:${h.line}  ${h.pattern}`).join('\n  ')}\n${found.length} occurrence(s).`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
