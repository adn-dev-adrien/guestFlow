import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from 'vitest';

// ui-uniformity-4 (loop dec3): every page reached from the Paramètres hub carries the back arrow to it.
// One row per settings route: its page file(s), and what makes the arrow (SettingsFormPage's default or an explicit target).
const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARROW = /backTo="\/settings"|<SettingsFormPage|backTo=\{backTo\}/;

const SETTINGS_PAGES = {
  '/settings/etablissement': ['pages/settings/EstablishmentSettingsPage.jsx'],
  '/properties': ['pages/PropertiesPage.jsx'],
  '/settings/plateformes': ['pages/settings/PlatformsSettingsPage.jsx'],
  '/parametres/conditions-generales': ['pages/settings/TermsSettingsPage.jsx'],
  '/parametres/options-ressources': ['pages/OptionsPage.jsx', 'pages/ResourcesPage.jsx'],
  '/parametres/vacances-fermetures': ['pages/SeasonsClosuresPage.jsx'],
  '/parametres/stock-blanchisserie': ['plugins/linen/LinenStockPage.jsx'],
  '/parametres/recettes': ['plugins/tariff-recipes/TariffRecipesPage.jsx'],
  '/parametres/paiements': ['plugins/online-payment/PaymentsSettingsPage.jsx'],
  '/parametres/bons-cadeaux': ['plugins/gift-vouchers/GiftVoucherSettings.jsx'],
  '/settings/tva-exercice': ['pages/settings/VatFiscalSettingsPage.jsx'],
  '/settings/emails': ['pages/settings/EmailSettingsPage.jsx'],
  '/settings/utilisateurs': ['pages/UserManagementPage.jsx'],
  '/parametres/acces-support': ['pages/settings/SupportAccessPage.jsx'],
  '/settings/systeme': ['pages/settings/SystemSettingsPage.jsx'],
  '/parametres/plugins': ['pages/PluginsPage.jsx'],
  '/mon-compte': ['pages/AccountPage.jsx'],
};

test.each(Object.entries(SETTINGS_PAGES))('%s: the back arrow leads to the hub', (_route, files) => {
  files.forEach((file) => {
    expect(fs.readFileSync(path.join(srcRoot, file), 'utf8'), file).toMatch(ARROW);
  });
});

test('Textes des e-mails goes back through its own return target', () => {
  expect(fs.readFileSync(path.join(srcRoot, 'pages/settings/EmailTextsSettingsPage.jsx'), 'utf8')).toMatch(/onBack=\{\(\) => leave\(returnTo\)\}/);
});

test('every route of the settings menu is in the table above', () => {
  const menu = fs.readFileSync(path.join(srcRoot, 'constants/settingsMenu.js'), 'utf8');
  const paths = [...menu.matchAll(/path: '(\/[a-z/-]+)'/g)].map((m) => m[1]);
  paths.filter((p) => p !== '/mon-compte' && p !== '/settings/emails/textes').forEach((p) => {
    expect(Object.keys(SETTINGS_PAGES), p).toContain(p);
  });
});
