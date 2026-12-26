import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from 'vitest';

// ui-uniformity-12 (loop dec3): the page root of a settings or form page is 900 (form) or 1240 (wide), nothing else (DESIGN.md).
const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = [
  'plugins/gift-vouchers/NewVoucherPage.jsx', 'plugins/gift-vouchers/GiftVoucherSettings.jsx', 'components/SettingsFormPage.jsx',
  'pages/AccountPage.jsx', 'pages/PropertyDetail.jsx', 'pages/settings/SupportAccessPage.jsx', 'pages/settings/PlatformsSettingsPage.jsx',
  'pages/settings/SettingsHomePage.jsx', 'pages/settings/TermsSettingsPage.jsx', 'pages/settings/EmailTextsSettingsPage.jsx',
  'pages/UserManagementPage.jsx',
];

test.each(PAGES)('%s: its page column is 900 or 1240', (file) => {
  const text = fs.readFileSync(path.join(srcRoot, file), 'utf8');
  const widths = [...text.matchAll(/maxWidth(?:: \{[^}]*?\w+: |: |\s*=\s*)(\d{3,4})\b/g)].map((m) => Number(m[1]));
  const wide = widths.filter((w) => w >= 700);
  expect(wide.length, file).toBeGreaterThan(0);
  wide.forEach((w) => expect([900, 1240], `${file} ${w}`).toContain(w));
});
