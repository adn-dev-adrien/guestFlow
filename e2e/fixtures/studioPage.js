// @ts-check
// Page-level helpers shared by the Studio characterization specs (e2e/specs/studio/). They name what the operator sees —
// roles, labels, visible words — and nothing of the Studio's components, so they survive the refactor unchanged.

const { expect } = require('@playwright/test');

const SAVE = 'Enregistrer';

/** The top action bar's Save button of a screen (« Enregistrer »). */
const saveButton = (page) => page.getByRole('button', { name: SAVE, exact: true });
const cancelButton = (page) => page.getByRole('button', { name: 'Annuler', exact: true });

/** The side navigation (« Studio »). */
const sidebar = (page) => page.getByRole('navigation', { name: 'Studio' });

/** Wait for the Studio's shell to be there and for the screen's own title to have replaced the loading state. */
async function waitForScreen(page, title) {
  await expect(page.getByRole('heading', { name: 'Studio du livret' })).toBeVisible({ timeout: 15_000 });
  if (title) await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
}

/** The phone preview's iframe — « Aperçu · <name> — téléphone ». */
const phone = (page) => page.frameLocator('iframe[title^="Aperçu"]');

/**
 * Save and wait until it is over and accepted: the button is disabled while it works, and again once the stored values equal
 * the draft; after a refusal it comes back enabled, which fails here.
 */
async function save(page) {
  await saveButton(page).click();
  await expect(saveButton(page)).toBeDisabled({ timeout: 10_000 });
  await expect(page.getByRole('progressbar')).toHaveCount(0, { timeout: 10_000 });
  await expect(saveButton(page)).toBeDisabled();
}

/** A switch by its accessible name. */
const toggle = (page, name) => page.getByRole('switch', { name });

module.exports = { saveButton, cancelButton, sidebar, waitForScreen, phone, save, toggle };
