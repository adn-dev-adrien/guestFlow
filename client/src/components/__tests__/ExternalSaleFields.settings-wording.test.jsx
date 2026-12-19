/**
 * Loop 2 round 2, reservations-calendar-sas-c4 — a text that names a settings page uses the menu's own words (« Paramètres › <page> », never « Réglages »),
 * and the page it names exists in the settings menu (specs/sas/outside-booking-sas.md rule 11, specs/settings/settings-rationalization.md).
 * The two client texts of the finding: the VAT-class help of the catalogue's « Vendable hors séjour » block and the last onboarding step's link.
 */
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { render, screen } from '@testing-library/react';
import ExternalSaleFields from '../ExternalSaleFields';
import { SETTINGS_ENTRIES } from '../../constants/settingsMenu';

const labelOf = (settingsPath) => SETTINGS_ENTRIES.find((entry) => entry.path === settingsPath).label;

test('the VAT-class help names « Paramètres › TVA & exercice », the menu entry of that page', () => {
  const classes = [{ vatClass: 'options', label: 'Prestations', externalRate: 20 }];
  render(<ExternalSaleFields value={{ sellableExternally: true, vatClass: '', externalVatRate: null }} onChange={() => {}} classes={classes} defaultClass="options" />);
  const help = screen.getByText(/Taux de toute la classe/);
  expect(help).toHaveTextContent(`Paramètres › ${labelOf('/settings/tva-exercice')}.`);
  expect(help.textContent).not.toMatch(/Réglages/);
});

test('the last onboarding step links « Paramètres › Textes des e-mails », the settings page it opens', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'OnboardingPage.jsx'), 'utf8');
  const entry = SETTINGS_ENTRIES.find((e) => e.path === '/settings/emails/textes') || { label: 'Textes des e-mails' };
  expect(source).toContain(`leave('/settings/emails/textes')} sx={LAST_STEP_LINK}>Paramètres › ${entry.label}</Link>`);
  expect(source).not.toMatch(/Réglages ›/);
});
