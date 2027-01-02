/**
 * Where a spec that left this repository went (specs/plugins/plugin-specs-in-their-repositories.md rules 7 and 9): the
 * line its domain `INDEX.md` keeps ends with ``Repo: `guestflow-plugin-<id>`.`` (or `guestflow-wordpress`). One parser
 * for every tool.
 */
import fs from 'node:fs';
import path from 'node:path';

const LINE = /^- `([a-z0-9-]+)`.*\bRepo:\s*`(guestflow-(?:plugin-[a-z0-9-]+|wordpress))`/;

/** The moved specs one domain index names → `[{ name, path, repo }]`. */
export function movedSpecsIn(domain, indexText) {
  return String(indexText || '').split('\n').map((line) => LINE.exec(line)).filter(Boolean)
    .map(([, name, repo]) => ({ name, path: `specs/${domain}/${name}.md`, repo }));
}

/** Every moved spec of `specs/` → name → `{ name, path, repo }`. */
export function readMovedSpecs(specsDir) {
  const out = new Map();
  if (!fs.existsSync(specsDir)) return out;
  for (const entry of fs.readdirSync(specsDir, { withFileTypes: true })) {
    const index = path.join(specsDir, entry.name, 'INDEX.md');
    if (!entry.isDirectory() || !fs.existsSync(index)) continue;
    for (const spec of movedSpecsIn(entry.name, fs.readFileSync(index, 'utf8'))) out.set(spec.name, spec);
  }
  return out;
}
