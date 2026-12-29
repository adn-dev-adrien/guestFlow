// @ts-check
// specs/guest-app/guest-app-estate-map.md §7 — one card made in the Studio from a model, photographed, placed with one touch on the map, put online,
// then read by a guest. The map tiles are stubbed: nothing leaves the machine.
import path from 'node:path';
import { request as playwrightRequest } from '@playwright/test';
import { test, expect } from '../../fixtures/test.js';
import { apiGet, apiSend, createStudioLodging } from '../../fixtures/studioSeed';
import { lodgingCodeOf } from '../../fixtures/dbSeed.js';
import { settingsEstate } from '../../fixtures/studioRoutes';
import { save, waitForScreen } from '../../fixtures/studioPage';
import { SERVER_PORT, API_TIMEOUT } from '../../clientUrl';

const TAG = Date.now().toString(36);
const TITLE = `Les brebis ${TAG}`;
const PHOTO = path.join(__dirname, '..', '..', 'fixtures', 'assets', 'studio-photo.png');
const OPS = '/api/guest-app/studio/subjects/establishment/main';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const storedCard = async (title = TITLE) => {
  const screen = await apiGet(`${OPS}/screens/domaine`);
  return screen.sections[0].fields[0].value.cards.find((c) => c.title.fr === title);
};

test.afterAll(async () => {
  const card = await storedCard();
  if (card) await apiSend('POST', `${OPS}/fields/estateMap/ops/remove`, { id: card.id });
});

const stubTiles = (page) => page.route(/data\.geopf\.fr|elevation-tiles-prod/, (route) => route.fulfill({ contentType: 'image/png', body: PIXEL, headers: { 'access-control-allow-origin': '*' } }));

test('a card « À placer » dragged from the list onto the map is placed there', async ({ page }) => {
  const title = `Le four ${TAG}`;
  const { card } = await apiSend('POST', `${OPS}/fields/estateMap/ops/create`, { card: { title: { fr: title } } });
  try {
    await stubTiles(page);
    await page.goto(settingsEstate());
    await waitForScreen(page, 'Le domaine');
    const canvas = page.locator('.maplibregl-canvas');
    await expect(canvas).toBeVisible();

    const from = await page.getByTitle(`Placer ${title}`, { exact: true }).boundingBox();
    const to = await canvas.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();

    await expect(page.locator(`.est-pin[aria-label="${title}"]`)).toBeVisible();
    await expect(page.getByTitle(`Placer ${title}`, { exact: true })).toHaveCount(0);
    expect((await storedCard(title)).lat).toEqual(expect.any(Number));
  } finally {
    await apiSend('POST', `${OPS}/fields/estateMap/ops/remove`, { id: card.id });
  }
});

test('a card made from a model and placed with one touch is read by a guest once online', async ({ page }) => {
  test.setTimeout(60_000);
  await stubTiles(page);
  await page.goto(settingsEstate());
  await waitForScreen(page, 'Le domaine');

  await page.getByRole('button', { name: 'Ajouter', exact: true }).first().click();
  await page.getByRole('menuitem', { name: 'Animaux' }).click();
  await page.getByRole('textbox', { name: /^Français/ }).first().fill(TITLE);

  await expect(page.getByText('Toucher la carte pour placer la fiche.')).toBeVisible();
  await page.locator('.maplibregl-canvas').click();
  await expect(page.getByText('Toucher la carte pour placer la fiche.')).toHaveCount(0);

  await page.getByRole('button', { name: 'Ajouter des photos' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Envoyer des photos' }).click()]);
  await chooser.setFiles(PHOTO);
  await page.getByLabel(/^Nom/).fill('Vanille');
  await save(page);

  const online = page.getByRole('switch', { name: 'En ligne' });
  await online.click();
  await expect(online).toBeChecked();

  const lodging = await createStudioLodging(`E2E domaine ${TAG}`);
  const guest = await playwrightRequest.newContext({ baseURL: `http://127.0.0.1:${SERVER_PORT}`, timeout: API_TIMEOUT });
  try {
    const opened = await guest.post('/public/v1/guest/sessions', { data: { lodgingCode: lodgingCodeOf(lodging.id) } });
    expect(opened.ok(), await opened.text()).toBeTruthy();
    const read = await guest.get('/public/v1/guest/estate');
    expect(read.ok(), await read.text()).toBeTruthy();
    const card = (await read.json()).data.cards.find((c) => c.title === TITLE);
    expect(card.cover.url).toBeTruthy();
    expect(card.blocks.map((b) => b.type)).toEqual(['portraits']);
    expect(card.blocks[0].items[0].name).toBe('Vanille');
  } finally {
    await guest.dispose();
  }
});
