import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';

// ui-uniformity-8 / -9 / -11 (loop dec3): source guards that keep the uniformity fixes from coming back.
const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') yield* walk(full);
    } else if (/\.jsx?$/.test(entry.name) && !/\.test\.jsx?$/.test(entry.name)) {
      yield full;
    }
  }
}
const sources = [...walk(srcRoot)].map((file) => ({ file: path.relative(srcRoot, file), text: fs.readFileSync(file, 'utf8') }));
const offenders = (re, allowed = []) => sources
  .filter(({ file }) => !allowed.includes(file))
  .flatMap(({ file, text }) => (text.match(re) || []).map((m) => `${file}: ${m.slice(0, 80)}`));

describe('ui-uniformity source guards', () => {
  test('section titles use the sectionHeader variant, never a raw h6 (DESIGN.md)', () => {
    // App.jsx: the phone top bar title; AddProductDialog: a price figure, not a title.
    expect(offenders(/variant="h6"/g, ['App.jsx', 'components/AddProductDialog.jsx'])).toEqual([]);
  });

  test('every IconButton carries an aria-label', () => {
    const bad = sources.flatMap(({ file, text }) => (text.match(/<IconButton\b(?:[^>{]|\{(?:[^{}]|\{[^{}]*\})*\}|=>)*>/g) || [])
      .filter((tag) => !/aria-label=/.test(tag) && !/\{\.\.\.[a-zA-Z]/.test(tag))
      .map((tag) => `${file}: ${tag.slice(0, 80)}`));
    expect(bad).toEqual([]);
  });

  test('one refresh word, one refresh icon, filled delete/edit/download/close icons', () => {
    expect(offenders(/Rafraîchir/g)).toEqual([]);
    expect(offenders(/icons-material\/(Refresh|DeleteOutline|EditOutlined|FileDownloadOutlined|Cancel)['"]/g)).toEqual([]);
  });
});
