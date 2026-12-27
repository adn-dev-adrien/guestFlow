// @ts-check
// Test 3/24 — auth/sidebar-navigation (spec §3.4 row 2 — covers the navigation surface).
// Visits each top-level page reachable from the sidebar and asserts the documented page
// header is visible. Pins the routing graph in App.js + the page rendering.
import { test, expect } from '@playwright/test';

const ROUTES = [
  { url: '/',                            heading: 'Tableau de bord' },
  { url: '/planning',                    heading: 'Planning' },
  // specs/planning/planning-two-views.md rule 2 — the calendar is the « Occupation » view of the planning; /calendar redirects to it.
  { url: '/planning?vue=occupation',     heading: 'Planning' },
  { url: '/calendar',                    heading: 'Planning' },
  { url: '/finance',                     heading: 'Suivi financier' },
  { url: '/comptabilite',                heading: 'Comptabilité' },
  // specs/plugins/plugins-phase-2-hosts.md rule 21 — the core compensations page, titled « Indemnités » so
  // the title fits a phone's bar (specs/design-system/ds-components.md rule 25).
  { url: '/finance/indemnites',          heading: 'Indemnités', exact: true },
  { url: '/devis',                       heading: 'Devis' },
  // Paramètres pages (specs/settings/settings-rationalization.md rule 2).
  { url: '/settings/etablissement',      heading: 'Établissement', exact: true },
  { url: '/settings/plateformes',        heading: 'Plateformes', exact: true },
  { url: '/settings/tva-exercice',       heading: 'TVA & exercice' },
  { url: '/settings/emails',             heading: 'E-mails & notifications' },
  { url: '/parametres/plugins',          heading: 'Plugins' },
  { url: '/settings/systeme',            heading: 'Système', exact: true },
  { url: '/settings/utilisateurs',       heading: 'Utilisateurs' },
  // specs/reservations/terms-acceptance-record.md — the CGV page.
  { url: '/parametres/conditions-generales', heading: 'Conditions générales' },
  { url: '/mon-compte',                  heading: 'Mon compte' },
  { url: '/properties',                  heading: 'Logements' },
  { url: '/clients',                     heading: 'Clients' },
  { url: '/school-holidays',             heading: 'Vacances scolaires' },
  { url: '/establishment-closures',      heading: /Fermetures/ },
  { url: '/parametres/stock-blanchisserie', heading: 'Linge' },
];

test('Every sidebar route renders its page header', async ({ page }) => {
  test.setTimeout(120_000);
  for (const { url, heading, exact = false } of ROUTES) {
    await page.goto(url);
    await expect(
      page.getByRole('heading', { name: heading, exact }).first(),
      `route ${url}`,
    ).toBeVisible({ timeout: 10_000 });
  }
});
