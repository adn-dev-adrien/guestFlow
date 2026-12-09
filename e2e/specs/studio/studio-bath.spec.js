// @ts-check
// Studio — what the operator does on the BATH's screens (a per-hour resource sold outside a stay, « Mon bain »).
// Characterization written on the Studio as it was before specs/guest-app/guest-app-studio-subject-interface.md
// (« Regression guard », §7): green today, green again after the refactor with only the addresses changed
// (e2e/fixtures/studioRoutes.js).
//
// Pins: spec rule 11 (a refused address shows the server's message under its field), rule 12 (dirty guard), rule 18
// (the phone draws the session's home); the bath's own rules of specs/guest-app/guest-app-bath-session-access.md
// (rules 9, 11, 12, 20: modules, « Ma séance » always on, the two https:// addresses of the ended screen, the booklet).
import { test, expect } from '../../fixtures/test.js';
import { createStudioBath, createStudioLodging, apiSend } from '../../fixtures/studioSeed';
import { bathModules, bathInfos, bathBooklet } from '../../fixtures/studioRoutes';
import {
  saveButton, cancelButton, sidebar, waitForScreen, phone, save, toggle,
} from '../../fixtures/studioPage';

const TAG = Date.now().toString(36);
let counter = 0;
const uniqueName = (label) => `Studio bain ${label} ${TAG}${counter++}`;

test.describe('Studio — the bath: Modules', () => {
  test('« Ma séance » is always on; another module switched off and saved stays off after a reload', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('modules'));
    await page.goto(bathModules(bath.id));
    await waitForScreen(page, 'Modules');

    const session = toggle(page, 'Ma séance, toujours affichée');
    await expect(session).toBeChecked();
    await expect(session).toBeDisabled();

    const orders = toggle(page, `Mes commandes pour ${bath.name}`);
    await expect(orders).toBeChecked();
    await orders.click();
    await expect(saveButton(page)).toBeEnabled();
    await cancelButton(page).click();
    await expect(orders).toBeChecked();

    await orders.click();
    await save(page);
    await page.reload();
    await waitForScreen(page, 'Modules');
    await expect(toggle(page, `Mes commandes pour ${bath.name}`)).not.toBeChecked();
    await expect(toggle(page, 'Ma séance, toujours affichée')).toBeChecked();
  });

  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 11 — the bath has its own « Venir au domaine » switch.
  test('« Venir au domaine » is a module of the bath, on by default, kept off after a reload', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('domaine'));
    await page.goto(bathModules(bath.id));
    await waitForScreen(page, 'Modules');
    const card = toggle(page, `Venir au domaine pour ${bath.name}`);
    await expect(card).toBeChecked();
    await card.click();
    await save(page);
    await page.reload();
    await waitForScreen(page, 'Modules');
    await expect(toggle(page, `Venir au domaine pour ${bath.name}`)).not.toBeChecked();
  });

  // Rules 5, 6 — the bath's contacts are the estate's: read-only, with the link.
  test('the contacts of the bath are read-only with a link to Paramètres', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('contacts'));
    await page.goto(bathInfos(bath.id));
    await waitForScreen(page, 'Infos du bain');
    await expect(page.getByRole('textbox', { name: 'Rôle' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Modifier dans Paramètres' })).toHaveAttribute('href', '/settings/etablissement');
  });

  test('the phone preview shows the session card, « Ma séance »: « À venir » with its sample session', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('apercu'));
    await page.goto(bathModules(bath.id));
    await waitForScreen(page, 'Modules');
    await expect(phone(page).getByText('À venir', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(phone(page).getByText('MON BAIN', { exact: false }).first()).toBeVisible();
  });

  test('leaving with unsaved changes asks first', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('garde'));
    await page.goto(bathModules(bath.id));
    await waitForScreen(page, 'Modules');
    await toggle(page, `Mes commandes pour ${bath.name}`).click();
    await sidebar(page).getByRole('button', { name: 'Infos du bain', exact: true }).click();
    await expect(page.getByText('Quitter sans enregistrer ?')).toBeVisible();
    await page.getByRole('button', { name: 'Quitter' }).click();
    await waitForScreen(page, 'Infos du bain');
  });
});

test.describe('Studio — the bath: Infos', () => {
  test('the app switch and the two addresses of the ended screen are kept after Save and a reload', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('infos'));
    await page.goto(bathInfos(bath.id));
    await waitForScreen(page, 'Infos du bain');
    const app = toggle(page, `${bath.name} dans l’application`);
    await expect(app).toBeChecked();

    await page.getByRole('textbox', { name: 'Adresse des bons cadeaux' }).fill('https://example.com/bons-cadeaux');
    await page.getByRole('textbox', { name: 'Adresse de la réservation du bain' }).fill('https://example.com/reserver');
    await save(page);
    await page.reload();
    await waitForScreen(page, 'Infos du bain');
    await expect(page.getByRole('textbox', { name: 'Adresse des bons cadeaux' })).toHaveValue('https://example.com/bons-cadeaux');
    await expect(page.getByRole('textbox', { name: 'Adresse de la réservation du bain' })).toHaveValue('https://example.com/reserver');

    await toggle(page, `${bath.name} dans l’application`).click();
    await save(page);
    await expect(sidebar(page).getByRole('button', { name: new RegExp(`${bath.name}\\s*Hors application`) })).toBeVisible();
    await page.reload();
    await waitForScreen(page, 'Infos du bain');
    await expect(toggle(page, `${bath.name} dans l’application`)).not.toBeChecked();
  });

  test('an http:// address is refused with the server\'s message under its field; nothing is saved; a https:// one then saves', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('refus'));
    await page.goto(bathInfos(bath.id));
    await waitForScreen(page, 'Infos du bain');
    const gift = page.getByRole('textbox', { name: 'Adresse des bons cadeaux' });
    await gift.fill('http://example.com/bons');
    await saveButton(page).click();

    await expect(gift).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('L’adresse doit commencer par https://.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Adresse de la réservation du bain' })).not.toHaveAttribute('aria-invalid', 'true');
    await expect(saveButton(page)).toBeEnabled();

    await gift.fill('https://example.com/bons');
    await save(page);
    await expect(page.getByText('L’adresse doit commencer par https://.')).toHaveCount(0);
    await page.reload();
    await waitForScreen(page, 'Infos du bain');
    await expect(page.getByRole('textbox', { name: 'Adresse des bons cadeaux' })).toHaveValue('https://example.com/bons');
  });
});

test.describe('Studio — the bath: Livret', () => {
  test('an existing page is added to the bath\'s booklet, shown, then published', async ({ page }) => {
    const bath = await createStudioBath(uniqueName('livret'));
    const lodging = await createStudioLodging(`Studio gite livret bain ${TAG}${counter++}`);
    const title = `Comment venir ${TAG}${counter++}`;
    await apiSend('POST', `/api/guest-app/studio/lodgings/${lodging.id}/pages`, { title: { fr: title }, slug: `venir-${TAG}${counter}` });

    await page.goto(bathBooklet(bath.id));
    await waitForScreen(page, 'Infos pratiques');
    await expect(page.getByText('Aucune page pour l’instant', { exact: false })).toBeVisible();

    await page.getByLabel('Ajouter une page existante').selectOption({ label: title });
    await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
    const shown = toggle(page, `Afficher ${title}`);
    await expect(shown).toBeChecked();

    await expect(page.getByText('Jamais publié', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: `Publier le livret de ${bath.name}`, exact: true }).click();
    await expect(page.getByText('Publié : les clients voient ces pages.')).toBeVisible();

    await page.reload();
    await waitForScreen(page, 'Infos pratiques');
    await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
    await expect(page.getByText('Publié : les clients voient ces pages.')).toBeVisible();
  });
});
