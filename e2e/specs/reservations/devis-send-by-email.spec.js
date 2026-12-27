// @ts-check
// specs/devis/devis-send-by-email.md rules 1, 4, 6a — the devis fiche against the real app + real API: the button that replaced
// « Envoyer la demande de paiement », and the send dialog locked on the quote template with its attachment named (the payload key
// a mocked client test cannot prove).
import { test, expect } from '@playwright/test';
import { createClient, createProperty, withRequest } from '../../fixtures/apiSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';

async function createDevis(propertyId, clientId) {
  return withRequest(async (ctx) => {
    const res = await ctx.post('/api/devis', {
      data: {
        propertyId, clientId, startDate: `${FAR_YEAR}-09-06`, endDate: `${FAR_YEAR}-09-09`, adults: 2, children: 0, babies: 0,
        platform: 'direct', checkInTime: '15:00', checkOutTime: '10:00', selectedOptions: [], customOptions: [], selectedResources: [],
      },
    });
    if (!res.ok()) throw new Error(`createDevis failed: ${res.status()} ${await res.text()}`);
    return res.json();
  });
}

// On a phone the bar folds its secondary actions into « Plus d'actions »: the entry is a menu item there.
async function openSendDialog(page, { mobile = false } = {}) {
  const property = await createProperty({ name: 'E2E devis-mail villa' });
  const client = await createClient({ firstName: 'Claire', lastName: 'Devismail', email: 'claire.devismail@example.test' });
  const devis = await createDevis(property.id, client.id);
  await page.goto(`/reservations/new?mode=devis&devisId=${devis.id}`);
  if (mobile) await page.getByRole('button', { name: 'Plus d\'actions' }).click({ timeout: 15_000 });
  const entry = page.getByRole(mobile ? 'menuitem' : 'button', { name: 'Envoyer le devis par e-mail' });
  await expect(entry).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole(mobile ? 'menuitem' : 'button', { name: 'Envoyer la demande de paiement' })).toHaveCount(0);
  await entry.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Aperçu de l\'e-mail')).toBeVisible();
  return dialog;
}

test('the devis fiche sends the quote: dialog on the quote template, no selector, the PDF named', async ({ page }) => {
  const dialog = await openSendDialog(page);
  await expect(dialog.getByText(/Pièce jointe : Devis-.+\.pdf/)).toBeVisible();
  await expect(dialog.getByLabel('Modèle')).toHaveCount(0);
  await expect(dialog.getByLabel('Sujet')).toHaveValue(/Votre devis de séjour/);
  await expect(dialog.getByText('claire.devismail@example.test')).toBeVisible();
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the button is reachable and the dialog fills the screen, without sideways scroll', async ({ page }) => {
    const dialog = await openSendDialog(page, { mobile: true });
    await expect(dialog.getByText(/Pièce jointe : Devis-.+\.pdf/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
