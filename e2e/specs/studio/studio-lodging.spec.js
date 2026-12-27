// @ts-check
// Studio — what the operator does on a LODGING's screens. Characterization written on the Studio as it was before
// specs/guest-app/guest-app-studio-subject-interface.md (« Regression guard », §7): it passes on today's screens and must
// pass again after the refactor with nothing changed but the addresses (e2e/fixtures/studioRoutes.js). It names what the
// operator sees — roles, labels, words, values after a reload — never a component, a class or an API address.
//
// Pins: spec rule 12 (dirty guard unchanged), rule 11 (a refusal shows the server's own message), rule 10 (Save / Cancel
// only when the draft differs), rule 18 (the phone preview draws what the draft says); the original screens' rules of
// specs/guest-app/guest-app.md (11bis modules, 16-20 booklet, 22-24 shop, home automation).
import { test, expect } from '../../fixtures/test.js';
import { createStudioLodging, apiGet, apiSend } from '../../fixtures/studioSeed';
import { withRequest } from '../../fixtures/apiSeed';
import {
  lodgingModules, lodgingInfos, lodgingBooklet, lodgingShop, lodgingHome,
} from '../../fixtures/studioRoutes';
import {
  saveButton, cancelButton, sidebar, waitForScreen, phone, save, toggle,
} from '../../fixtures/studioPage';

const TAG = Date.now().toString(36);
let counter = 0;
// The API normalizes a name's capitals (« Studio Bain » → « Studio bain »): a name written the way it comes back keeps every
// assertion on the visible name exact.
const uniqueName = (label) => `Studio ${label} ${TAG}${counter++}`;

const WIFI = { available: true, network: 'Reseau E2E', password: 'secret-e2e', note: '' };

test.describe('Studio — a lodging: Modules', () => {
  test('a module switched off and saved stays off after a reload; Cancel brings the saved state back', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('modules'), { wifi: WIFI });
    await page.goto(lodgingModules(lodging.id));
    await waitForScreen(page, 'Modules');
    const wifi = toggle(page, `Wifi pour ${lodging.name}`);
    await expect(wifi).toBeChecked();
    await expect(saveButton(page)).toBeDisabled();
    await expect(cancelButton(page)).toBeDisabled();

    await wifi.click();
    await expect(wifi).not.toBeChecked();
    await expect(saveButton(page)).toBeEnabled();
    await cancelButton(page).click();
    await expect(wifi).toBeChecked();
    await expect(saveButton(page)).toBeDisabled();

    await wifi.click();
    await save(page);
    await page.reload();
    await waitForScreen(page, 'Modules');
    await expect(toggle(page, `Wifi pour ${lodging.name}`)).not.toBeChecked();
  });

  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 11 — its own switch, on by default, independent of « Pratique ».
  test('« Venir au domaine » is a module of its own, on by default, switched off and kept after a reload without touching « Pratique »', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('domaine'));
    await page.goto(lodgingModules(lodging.id));
    await waitForScreen(page, 'Modules');
    const card = toggle(page, `Venir au domaine pour ${lodging.name}`);
    const pratique = toggle(page, `Pratique pour ${lodging.name}`);
    await expect(card).toBeChecked();
    const pratiqueWas = await pratique.isChecked();
    await card.click();
    await save(page);
    await page.reload();
    await waitForScreen(page, 'Modules');
    await expect(toggle(page, `Venir au domaine pour ${lodging.name}`)).not.toBeChecked();
    expect(await toggle(page, `Pratique pour ${lodging.name}`).isChecked()).toBe(pratiqueWas);
  });

  test('« Monter » reorders the modules; the order is kept after a reload', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('ordre'));
    await page.goto(lodgingModules(lodging.id));
    await waitForScreen(page, 'Modules');
    const names = () => page.getByRole('switch').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
    // « Modules » is also the sidebar's button: the list itself is drawn when its first switch is.
    await expect(toggle(page, `Wifi pour ${lodging.name}`)).toBeVisible();
    const before = await names();
    const wifiAt = before.indexOf(`Wifi pour ${lodging.name}`);
    expect(wifiAt).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Monter Wifi', exact: true }).click();
    await save(page);
    const after = await names();
    expect(after.indexOf(`Wifi pour ${lodging.name}`)).toBe(wifiAt - 1);

    await page.reload();
    await waitForScreen(page, 'Modules');
    await expect.poll(names).toEqual(after);
  });

  test('the phone preview redraws on a switch: the Wifi tile goes and comes back before anything is saved', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('apercu'), { wifi: WIFI });
    await page.goto(lodgingModules(lodging.id));
    await waitForScreen(page, 'Modules');
    const tile = phone(page).getByRole('button', { name: 'Wifi', exact: true });
    await expect(tile).toBeVisible({ timeout: 15_000 });

    await toggle(page, `Wifi pour ${lodging.name}`).click();
    await expect(tile).toHaveCount(0);
    await toggle(page, `Wifi pour ${lodging.name}`).click();
    await expect(tile).toBeVisible();
  });

  test('leaving with unsaved changes asks first; « Rester » keeps the draft, « Quitter » drops it', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('garde'), { wifi: WIFI });
    await page.goto(lodgingModules(lodging.id));
    await waitForScreen(page, 'Modules');
    const wifi = toggle(page, `Wifi pour ${lodging.name}`);
    await wifi.click();

    await sidebar(page).getByRole('button', { name: 'Livret', exact: true }).click();
    await expect(page.getByText('Quitter sans enregistrer ?')).toBeVisible();
    await page.getByRole('button', { name: 'Rester' }).click();
    await expect(page.getByText('Quitter sans enregistrer ?')).toHaveCount(0);
    await expect(wifi).not.toBeChecked();
    expect(page.url()).toContain(`/${lodging.id}/modules`);

    await sidebar(page).getByRole('button', { name: 'Livret', exact: true }).click();
    await page.getByRole('button', { name: 'Quitter' }).click();
    await expect(page.getByText(`Livret de ${lodging.name}`)).toBeVisible();
    expect(page.url()).toContain(`/${lodging.id}/livret`);

    await page.goto(lodgingModules(lodging.id));
    await waitForScreen(page, 'Modules');
    await expect(toggle(page, `Wifi pour ${lodging.name}`)).toBeChecked();
  });
});

test.describe('Studio — a lodging: Infos', () => {
  test('the app switch and the wifi are kept after Save and a reload', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('infos'));
    await page.goto(lodgingInfos(lodging.id));
    await waitForScreen(page, 'Infos du logement');

    await toggle(page, 'Wifi disponible').click();
    await page.getByRole('textbox', { name: 'Nom du réseau' }).fill('Reseau Studio');
    await page.getByRole('textbox', { name: 'Mot de passe' }).fill('mot-de-passe-studio');
    await save(page);

    await page.reload();
    await waitForScreen(page, 'Infos du logement');
    await expect(toggle(page, 'Wifi disponible')).toBeChecked();
    await expect(page.getByRole('textbox', { name: 'Nom du réseau' })).toHaveValue('Reseau Studio');
    await expect(page.getByRole('textbox', { name: 'Mot de passe' })).toHaveValue('mot-de-passe-studio');
  });

  test('the app switch off is kept: the lodging is then listed « Hors application »', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('horsapp'));
    await page.goto(lodgingInfos(lodging.id));
    await waitForScreen(page, 'Infos du logement');
    const app = toggle(page, `Application clients pour ${lodging.name}`);
    await expect(app).toBeChecked();
    await app.click();
    await save(page);
    await expect(sidebar(page).getByRole('button', { name: new RegExp(`${lodging.name}\\s*Hors application`) })).toBeVisible();
    await page.reload();
    await waitForScreen(page, 'Infos du logement');
    await expect(toggle(page, `Application clients pour ${lodging.name}`)).not.toBeChecked();
  });

  test('a wifi without a network name is refused with the server\'s message and the draft stays', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('refus'));
    await page.goto(lodgingInfos(lodging.id));
    await waitForScreen(page, 'Infos du logement');
    await toggle(page, 'Wifi disponible').click();
    await saveButton(page).click();
    await expect(page.getByText('Le nom du réseau est obligatoire quand le wifi est disponible.')).toBeVisible();
    await expect(saveButton(page)).toBeEnabled();
    await expect(toggle(page, 'Wifi disponible')).toBeChecked();
  });

  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 5 — the contacts are the estate's: read-only lines and a link to where they change.
  test('the contacts are the estate\'s, read-only, one line each, with a link to Paramètres; the phone preview shows the Emergency tile once the module is on', async ({ page }) => {
    const before = (await apiGet('/api/settings')).company.guestContacts;
    try {
      await apiSend('PUT', '/api/settings', { company: { guestContacts: [{ name: 'Dr Martin', role: 'Médecin', phone: '0612345678' }, { name: 'Voisin' }] } });
      const lodging = await createStudioLodging(uniqueName('urgence'));
      await apiSend('PUT', `/api/guest-app/lodgings/${lodging.id}`, {
        modules: (await apiSend('GET', `/api/guest-app/lodgings/${lodging.id}`)).modules
          .map(({ key, on }, order) => ({ key, on: key === 'contacts' ? true : on, order })),
      });
      await page.goto(lodgingInfos(lodging.id));
      await waitForScreen(page, 'Infos du logement');
      await expect(page.getByText('Dr Martin · Médecin · 0612345678')).toBeVisible();
      await expect(page.getByText('Voisin', { exact: true })).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Rôle' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Modifier dans Paramètres' })).toHaveAttribute('href', '/settings/etablissement');
      await expect(phone(page).getByText('Urgences', { exact: false }).first()).toBeVisible({ timeout: 15_000 });
    } finally {
      await apiSend('PUT', '/api/settings', { company: { guestContacts: before } });
    }
  });
});

test.describe('Studio — a lodging: Livret', () => {
  test('the list shows the booklet\'s pages; « Nouvelle page » creates one that opens its editor; a new title is kept after Save and a reload', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('livret'));
    await page.goto(lodgingBooklet(lodging.id));
    await waitForScreen(page, `Livret de ${lodging.name}`);
    await expect(page.getByText('Bienvenue', { exact: true })).toBeVisible();
    await expect(page.getByText('Arrivée', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Nouvelle page' }).click();
    await page.getByRole('textbox', { name: 'Titre' }).fill('Règles du jardin');
    await page.getByRole('button', { name: 'Créer la page' }).click();
    await expect(page).toHaveURL(new RegExp(`/${lodging.id}/livret/\\d+$`), { timeout: 10_000 });
    // The closing dialog's own « Titre » field holds the same text during its exit transition: while the editor is still
    // loading, `.first()` would find that one, and the title typed below would go into a dialog on its way out.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Titre', exact: false }).first()).toHaveValue('Règles du jardin', { timeout: 10_000 });

    await page.getByRole('textbox', { name: 'Titre', exact: false }).first().fill('Règles du jardin et du bain');
    await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
    await expect(page.getByText('Brouillon enregistré.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Titre', exact: false }).first()).toHaveValue('Règles du jardin et du bain', { timeout: 10_000 });

    await page.goto(lodgingBooklet(lodging.id));
    await expect(page.getByText('Règles du jardin et du bain', { exact: true })).toBeVisible();
  });

  test('a page\'s publish switch is saved at once and « Publier » publishes the booklet', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('publier'));
    await page.goto(lodgingBooklet(lodging.id));
    await waitForScreen(page, `Livret de ${lodging.name}`);
    const arrivee = toggle(page, `« Arrivée » visible dans le livret de ${lodging.name}`);
    await expect(arrivee).toBeChecked();
    await arrivee.click();
    await expect(arrivee).not.toBeChecked();
    await page.reload();
    await waitForScreen(page, `Livret de ${lodging.name}`);
    await expect(toggle(page, `« Arrivée » visible dans le livret de ${lodging.name}`)).not.toBeChecked();

    await expect(page.getByText('Jamais publié : les clients voient un livret vide.')).toBeVisible();
    await page.getByRole('button', { name: `Publier le livret de ${lodging.name}` }).click();
    await expect(page.getByText(`Livret de ${lodging.name} publié.`)).toBeVisible();
    await expect(page.getByText(/Publié le .*à jour\./)).toBeVisible();
  });
});

test.describe('Studio — a lodging: Boutique', () => {
  test('a sellable item\'s « Vendu dans l\'app » switch is kept after Save and a reload', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('boutique'));
    const title = `Tisane ${TAG}${counter++}`;
    await apiSend('POST', '/api/options', { title, price: 4, priceType: 'per_stay', propertyIds: [lodging.id] });
    await page.goto(lodgingShop(lodging.id));
    await waitForScreen(page, 'Boutique');
    await page.getByRole('button', { name: title }).click();
    const sold = page.getByRole('switch', { name: 'Vendu dans l’app' });
    await expect(sold).not.toBeChecked();
    await sold.click();
    await save(page);

    await page.reload();
    await waitForScreen(page, 'Boutique');
    await page.getByRole('button', { name: title }).click();
    await expect(page.getByRole('switch', { name: 'Vendu dans l’app' })).toBeChecked();
    await expect(page.getByText('Vendu dans l’app', { exact: true }).first()).toBeVisible();
  });
});

test.describe('Studio — a lodging: Domotique', () => {
  test('the screen loads with the channel\'s state and its blocks off; Cancel drops a block just switched on', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('domo'));
    await page.goto(lodgingHome(lodging.id));
    await waitForScreen(page, 'Domotique');
    // The channel says its state (never polled, or just polled by another spec of the run); the screen works either way.
    await expect(page.getByText(/Sowel n’a encore rien envoyé\.|Reçu de Sowel/)).toBeVisible();
    await expect(page.getByText('Ce que voient les clients de ' + lodging.name)).toBeVisible();
    const rooms = toggle(page, `Pièces pour ${lodging.name}`);
    await expect(rooms).not.toBeChecked();
    await rooms.click();
    await expect(saveButton(page)).toBeEnabled();
    await cancelButton(page).click();
    await expect(rooms).not.toBeChecked();
    await expect(saveButton(page)).toBeDisabled();
  });

  test('a block switched on with no equipment or item (no Sowel here) is refused with the server\'s message', async ({ page }) => {
    const lodging = await createStudioLodging(uniqueName('domo2'));
    await page.goto(lodgingHome(lodging.id));
    await waitForScreen(page, 'Domotique');
    await toggle(page, `Pluie pour ${lodging.name}`).click();
    await saveButton(page).click();
    await expect(page.getByText('Choisir un équipement.')).toBeVisible();
    await expect(saveButton(page)).toBeEnabled();
    // Without Sowel there is no equipment to pick: a list block switched on with no item is refused too.
    await toggle(page, `Pièces pour ${lodging.name}`).click();
    await saveButton(page).click();
    await expect(page.getByText('Ajouter au moins une pièce, ou couper le bloc.')).toBeVisible();
  });
});
