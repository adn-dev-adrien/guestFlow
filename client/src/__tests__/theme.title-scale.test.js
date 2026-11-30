// specs/reservations/composed-stay-shared-options.md rules 17-19 — the title scale of the whole application: `sectionHeader` is the h2 of a card (1.3rem, 1.2rem
// on xs), `subsectionHeader` the h3 inside it, and no reservation card sets a local font size on a title.
import fs from 'node:fs';
import path from 'node:path';
import theme from '../theme';

test('rule 17 — sectionHeader is the serif h2 of a card, 1.3rem and 1.2rem on xs', () => {
  const variant = theme.typography.sectionHeader;
  expect(variant.fontSize).toBe('1.3rem');
  expect(variant.fontWeight).toBe(600);
  expect(Object.entries(variant).find(([key]) => key.startsWith('@media'))[1].fontSize).toBe('1.2rem');
  expect(theme.components.MuiTypography.defaultProps.variantMapping.sectionHeader).toBe('h2');
});

test('rule 18 — subsectionHeader is a sans-serif 600 h3 of 1rem', () => {
  const variant = theme.typography.subsectionHeader;
  expect(variant.fontSize).toBe('1rem');
  expect(variant.fontWeight).toBe(600);
  expect(variant.fontFamily).not.toBe(theme.typography.sectionHeader.fontFamily);
  expect(theme.components.MuiTypography.defaultProps.variantMapping.subsectionHeader).toBe('h3');
});

test('rule 19 — no title of a reservation card carries a local font size', () => {
  const dir = path.join(__dirname, '../components/reservation');
  const offenders = fs.readdirSync(dir).filter((file) => file.endsWith('.jsx'))
    .filter((file) => /variant="(sub)?sectionHeader"[^>]*fontSize/.test(fs.readFileSync(path.join(dir, file), 'utf8')));
  expect(offenders).toEqual([]);
});
