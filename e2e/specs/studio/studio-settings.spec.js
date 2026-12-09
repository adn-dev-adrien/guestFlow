// @ts-check
// Studio — the establishment's shared settings: Service, Pratique, Application, Photos. Characterization written on the
// Studio as it was before specs/guest-app/guest-app-studio-subject-interface.md (« Regression guard », §7); the screens
// move to « Établissement » in the refactor (rule 16) and these specs must pass again with only the addresses changed
// (e2e/fixtures/studioRoutes.js).
//
// Pins: spec rule 26 (the establishment keeps its storage: a value saved here is read back as it was), rules 10-12 (Save /
// Cancel, refusals, dirty guard); the screens' own rules of specs/guest-app/guest-app.md (40-41bis service hours and
// fulfilment, 48 settings) and guest-app-local-amenities.md (rules 12-16, « Pratique »).
//
// The settings are one global record: the specs of this file run in order, never in parallel, and put back what they
// changed.
import path from 'node:path';
import { test, expect } from '../../fixtures/test.js';
import { apiSend, apiGet } from '../../fixtures/studioSeed';
import {
  settingsService, settingsPlaces, settingsApplication, settingsPhotos,
} from '../../fixtures/studioRoutes';
import {
  saveButton, cancelButton, waitForScreen, save,
} from '../../fixtures/studioPage';

test.describe.configure({ mode: 'serial' });

const TAG = Date.now().toString(36);
const PHOTO = path.join(__dirname, '..', '..', 'fixtures', 'assets', 'studio-photo.png');
const EMPTY_WEEK = Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((d) => [d, []]));

let initial;
test.beforeAll(async () => {
  initial = await apiGet('/api/guest-app/studio/settings');
});
test.afterAll(async () => {
  await apiSend('PUT', '/api/guest-app/studio/settings', {
    fulfilment: initial.fulfilment, pickupPlace: initial.pickupPlace || null, appName: initial.appName,
  });
  await apiSend('PUT', '/api/guest-app/service-hours', { weekly: EMPTY_WEEK, exceptions: [] });
});

test.describe('Studio — Service', () => {
  test('« À retirer » asks for the pickup place; a place and a Monday range are kept after Save and a reload; Cancel restores', async ({ page }) => {
    await page.goto(settingsService());
    await waitForScreen(page, 'Service');
    const delivery = page.getByRole('button', { name: 'Livrées au logement' });
    const pickup = page.getByRole('button', { name: 'À retirer' });
    await expect(delivery).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('textbox', { name: /Lieu de retrait/ })).toHaveCount(0);

    await pickup.click();
    const place = page.getByRole('textbox', { name: /Lieu de retrait/ });
    await expect(place).toBeVisible();
    await expect(page.getByText('Lieu où le client récupère sa commande.')).toBeVisible();
    await cancelButton(page).click();
    await expect(delivery).toHaveAttribute('aria-pressed', 'true');

    await pickup.click();
    await page.getByRole('textbox', { name: /Lieu de retrait/ }).fill(`À l’accueil ${TAG}`);
    const monday = page.getByRole('group', { name: 'Lundi', exact: true });
    await monday.getByRole('button', { name: 'Ajouter une plage' }).click();
    await expect(monday.getByRole('combobox', { name: 'Lundi, plage 1, début' })).toBeVisible();
    await save(page);

    await page.reload();
    await waitForScreen(page, 'Service');
    await expect(page.getByRole('button', { name: 'À retirer' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('textbox', { name: /Lieu de retrait/ })).toHaveValue(`À l’accueil ${TAG}`);
    await expect(page.getByRole('group', { name: 'Lundi', exact: true }).getByRole('combobox', { name: 'Lundi, plage 1, début' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Mardi', exact: true }).getByText('Fermé.')).toBeVisible();
  });

  test('a day\'s range can be removed and the closing exception of a date is kept', async ({ page }) => {
    await page.goto(settingsService());
    await waitForScreen(page, 'Service');
    const monday = page.getByRole('group', { name: 'Lundi', exact: true });
    await monday.getByRole('button', { name: /Retirer la plage 1/ }).click();
    await expect(monday.getByText('Fermé.')).toBeVisible();
    await page.getByLabel('Date', { exact: true }).fill(`${new Date().getFullYear() + 1}-07-14`);
    await page.getByRole('button', { name: 'Fermer ce jour' }).click();
    await expect(page.getByText('Fermé', { exact: true })).toBeVisible();
    await save(page);

    await page.reload();
    await waitForScreen(page, 'Service');
    await expect(page.getByRole('group', { name: 'Lundi', exact: true }).getByText('Fermé.')).toBeVisible();
    await expect(page.getByText('Fermé', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Retirer l’exception du/ })).toHaveCount(1);
  });

  test('leaving with an unsaved change asks first', async ({ page }) => {
    await page.goto(settingsService());
    await waitForScreen(page, 'Service');
    await page.getByRole('button', { name: 'Livrées au logement' }).click();
    await expect(saveButton(page)).toBeEnabled();
    await page.getByRole('navigation', { name: 'Studio' }).getByRole('button', { name: 'Photos', exact: true }).click();
    await expect(page.getByText('Quitter sans enregistrer ?')).toBeVisible();
    await page.getByRole('button', { name: 'Rester' }).click();
    await expect(saveButton(page)).toBeEnabled();
    await cancelButton(page).click();
  });
});

test.describe('Studio — Pratique', () => {
  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 9-10 — the destination and the estate's position are Réglages › Établissement's, not the Studio's.
  test('Pratique holds no destination and no estate position, not even read-only; a place is added, edited and deleted through the dialog', async ({ page }) => {
    await page.goto(settingsPlaces());
    await waitForScreen(page, 'Pratique');
    await expect(page.getByText('Lieux autour du domaine', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Position du domaine')).toHaveCount(0);
    await expect(page.getByText('Venir au domaine')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: /Identifiant Google|Nom dans la navigation/ })).toHaveCount(0);

    const name = `Boulangerie ${TAG}`;
    await page.getByRole('button', { name: 'Ajouter un lieu' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Ajouter un lieu')).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Catégorie' }).click();
    await page.getByRole('option', { name: 'Boulangeries' }).click();
    await dialog.getByRole('textbox', { name: /^Nom/ }).first().fill(name);
    await dialog.getByRole('textbox', { name: /^Position/ }).fill('45.1502, 4.6151');
    await dialog.getByRole('spinbutton', { name: /Temps en voiture/ }).fill('9');
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText('Enregistré.')).toBeVisible();
    await expect(page.getByText(name, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: `Modifier ${name}` }).click();
    const edit = page.getByRole('dialog');
    await expect(edit.getByText('Modifier le lieu')).toBeVisible();
    await edit.getByRole('textbox', { name: /^Note$/ }).fill('Pain au levain');
    await edit.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: `Modifier ${name}` }).click();
    await expect(page.getByRole('dialog').getByRole('textbox', { name: /^Note$/ })).toHaveValue('Pain au levain');
    await page.getByRole('dialog').getByRole('button', { name: 'Annuler' }).click();

    await page.getByRole('button', { name: `Supprimer ${name}` }).click();
    await expect(page.getByText('Supprimer ce lieu ?')).toBeVisible();
    await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
    await expect(page.getByText('Lieu supprimé.')).toBeVisible();
    await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  });

  test('a waste place with nothing ticked to drop off is refused with the server\'s message in the dialog', async ({ page }) => {
    await page.goto(settingsPlaces());
    await waitForScreen(page, 'Pratique');
    await page.getByRole('button', { name: 'Ajouter un lieu' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: /^Nom/ }).first().fill(`Point tri ${TAG}`);
    await dialog.getByRole('textbox', { name: /^Position/ }).fill('45.1502, 4.6151');
    await dialog.getByRole('spinbutton', { name: /Temps en voiture/ }).fill('9');
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dialog.getByText('Cochez au moins ce qu’on peut y déposer.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Annuler' }).click();
  });

  test('a place too far from the estate is refused with the server\'s message in the dialog', async ({ page }) => {
    await page.goto(settingsPlaces());
    await waitForScreen(page, 'Pratique');
    await page.getByRole('button', { name: 'Ajouter un lieu' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Catégorie' }).click();
    await page.getByRole('option', { name: 'Boulangeries' }).click();
    await dialog.getByRole('textbox', { name: /^Nom/ }).first().fill(`Trop loin ${TAG}`);
    await dialog.getByRole('textbox', { name: /^Position/ }).fill('48.8566, 2.3522');
    await dialog.getByRole('spinbutton', { name: /Temps en voiture/ }).fill('9');
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dialog.getByText(/km du domaine : la carte couvre 15 km autour/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Annuler' }).click();
  });
});

test.describe('Studio — Application', () => {
  test('the app name is kept after Save and a reload; the Soliomap synchronisation button is there', async ({ page }) => {
    await page.goto(settingsApplication());
    await waitForScreen(page, 'Application');
    const name = page.getByRole('textbox', { name: 'Nom de l’app' });
    await name.fill(`Appli ${TAG}`);
    await save(page);
    await expect(page.getByText('Réglages enregistrés.')).toBeVisible();
    await page.reload();
    await waitForScreen(page, 'Application');
    await expect(page.getByRole('textbox', { name: 'Nom de l’app' })).toHaveValue(`Appli ${TAG}`);

    // Not clicked: the suite reaches no outside service.
    await expect(page.getByRole('button', { name: /^Synchronis/ })).toBeVisible();
  });

  test('Cancel puts the saved name back', async ({ page }) => {
    await page.goto(settingsApplication());
    await waitForScreen(page, 'Application');
    const name = page.getByRole('textbox', { name: 'Nom de l’app' });
    await expect(name).toHaveValue(`Appli ${TAG}`);
    await name.fill('Autre nom');
    await cancelButton(page).click();
    await expect(name).toHaveValue(`Appli ${TAG}`);
  });
});

test.describe('Studio — Photos', () => {
  test('a photo is uploaded, its alternative text is kept after Save and a reload', async ({ page }) => {
    // The count below is taken once the screen's own answer is in, and the upload is awaited on its answer: neither depends on how long the runner takes.
    const screenLoaded = page.waitForResponse((res) => res.request().method() === 'GET' && /\/screens\/[^/?]+(\?|$)/.test(res.url()));
    await page.goto(settingsPhotos());
    await screenLoaded;
    await waitForScreen(page, 'Photos');
    // One card per photo, each with its French alternative text: the count of those fields says a photo was added. (An image
    // with no alternative text yet is not an « img » to the accessibility tree, and other specs may have left photos.)
    const altFields = page.getByRole('textbox', { name: 'Français', exact: true });
    const before = await altFields.count();
    const uploaded = page.waitForResponse((res) => res.request().method() === 'POST' && /\/ops\//.test(res.url()));
    await page.locator('input[type="file"]').setInputFiles(PHOTO);
    expect((await uploaded).ok()).toBe(true);
    await expect.poll(() => altFields.count(), { timeout: 15_000 }).toBeGreaterThan(before);

    const alt = `Vue du jardin ${TAG}`;
    // The photo just sent comes first; its alternative text has a French and an English field.
    await page.getByRole('textbox', { name: 'Français', exact: true }).first().fill(alt);
    const saveAlt = page.getByRole('button', { name: 'Enregistrer' }).first();
    await expect(saveAlt).toBeEnabled();
    await saveAlt.click();
    await expect(saveAlt).toBeDisabled();

    await page.reload();
    await waitForScreen(page, 'Photos');
    await expect(page.getByRole('textbox', { name: 'Français', exact: true }).first()).toBeVisible();
    await expect.poll(() => page.getByRole('textbox', { name: 'Français', exact: true }).evaluateAll((els) => els.map((el) => el.value)))
      .toContain(alt);
  });
});
