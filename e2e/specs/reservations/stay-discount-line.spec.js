// @ts-check
// specs/devis/devis-discount-line.md rules 3-5, 8, 10, 12 — the stay discount block of the Finance card: a percentage typed, the server's refusal on the field,
// the amount mode, the summary line before « Total du séjour », and the value kept by the save — at 390 and 1280 px.
import { test, expect } from '@playwright/test';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { FAR_YEAR } from '../../fixtures/farYear.js';
import { openPriceFields } from '../../fixtures/ficheFolds.js';

for (const [name, size] of [['mobile', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 900 }]]) {
  test(`stay discount line on a saved stay (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    const property = await createProperty({ name: `Remise ${name}` });
    const client = await createClient({ firstName: 'Remise', lastName: name });
    const stay = await createReservation({ propertyId: property.id, clientId: client.id, startDate: `${FAR_YEAR}-10-${name === 'mobile' ? '06' : '13'}`, endDate: `${FAR_YEAR}-10-${name === 'mobile' ? '09' : '16'}` });
    await page.goto(`/reservations/${stay.id}`);
    await openPriceFields(page);

    await expect(page.getByLabel('Réduction (%)')).toBeVisible();
    await expect(page.getByLabel('Libellé (facultatif)')).toBeVisible();
    await expect(page.getByText('Vide : pas de réduction.')).toBeVisible();

    await page.getByLabel('Réduction (%)').fill('10');
    await page.getByLabel('Libellé (facultatif)').fill('Remise fidélité');
    await expect(page.getByText(/^Remise fidélité \(10\s%\)$/)).toBeVisible({ timeout: 15_000 });

    await page.getByLabel('Réduction (%)').fill('150');
    await expect(page.getByText(/Au plus 100\s%/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/^Remise fidélité \(/)).toHaveCount(0);

    await page.getByRole('button', { name: 'En euros' }).click();
    await page.getByLabel('Réduction (€)').fill('5');
    await expect(page.getByText(/^−\s5,00\s€$/)).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('Réduction (€)').fill('999999');
    await expect(page.getByText(/^Au plus .*le montant du séjour hors taxe de séjour$/)).toBeVisible({ timeout: 15_000 });

    await page.getByLabel('Réduction (€)').fill('5');
    await expect(page.getByText(/^−\s5,00\s€$/)).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.waitForURL((url) => url.pathname !== `/reservations/${stay.id}`, { timeout: 15_000 });

    await page.goto(`/reservations/${stay.id}`);
    await expect(page.getByText('Réduction sur le séjour : 5 € · Remise fidélité')).toBeVisible({ timeout: 15_000 });
    await openPriceFields(page);
    await expect(page.getByLabel('Réduction (€)')).toHaveValue('5', { timeout: 15_000 });
    await expect(page.getByLabel('Libellé (facultatif)')).toHaveValue('Remise fidélité');
    await expect(page.getByText(/^−\s5,00\s€$/)).toBeVisible({ timeout: 15_000 });
  });
}
