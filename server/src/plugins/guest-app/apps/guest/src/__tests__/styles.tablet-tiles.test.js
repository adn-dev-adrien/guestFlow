// specs/guest-app/guest-app.md rule 51 (loop December 3, guest-stay-3) — between 600 and 899 px the endless tile row keeps tiles of a phone's size,
// not 330 px squares.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = fs.readFileSync(path.resolve(__dirname, '../styles.css'), 'utf8');

describe('styles — tile row on a tablet in portrait', () => {
  it('caps the looped tile width from 600 to 899 px', () => {
    const m = CSS.match(/@media \(min-width:600px\) and \(max-width:899px\)\{\.app:not\(\.desk\) \.tiles\.loop\{grid-auto-columns:min\([^;]*,(\d+)px\)\}\}/);
    expect(m).not.toBeNull();
    expect(Number(m[1])).toBeLessThanOrEqual(140);
  });
});
