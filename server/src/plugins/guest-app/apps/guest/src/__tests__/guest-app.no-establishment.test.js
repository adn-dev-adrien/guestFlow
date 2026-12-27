// specs/guest-app/guest-app.md rule 120 (loop December 3, genericity-2) — the guest app's sources name no establishment: the name comes from the server
// (`/me.appName`, the install manifest). « Soliomap » is the activities product's own name and stays.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
    return /\.(jsx?|json|css)$/.test(entry.name) ? [full] : [];
  });
}

describe('the guest app\'s sources', () => {
  it('name no establishment (« Solio » outside « Soliomap »)', () => {
    const offenders = sources(SRC).filter((file) => /Solio(?!map)/i.test(fs.readFileSync(file, 'utf8'))).map((file) => path.relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
