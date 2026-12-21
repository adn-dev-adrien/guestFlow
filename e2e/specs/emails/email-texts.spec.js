// @ts-check
// specs/emails/guest-email-texts-made-simple.md §7 E2E — fill a property's arrival facts and see them in the
// « Accès et arrivée » preview, export the texts then re-import them (one changed row, one refused
// row), run a test send that lands in the dev mail catcher with its HTML part (rule 37), and open a
// text from a sentence of the preview (rule 45), and reach the page from E-mails › Modèles then go
// back there (rules 53, 54, 57).
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { createClient, createProperty, createReservation } from '../../fixtures/apiSeed.js';
import { setCompanySetting } from '../../fixtures/dbSeed.js';
import { OUTBOX } from '../../fixtures/accountSecurity.js';

const isoOffset = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const COMPANY_EMAIL = 'textes-e2e@guestflow.test';

test.describe('Textes des e-mails', () => {
  let property;
  let previousEmail;

  // A stay far enough ahead that no sequence email of it is due: it must not reach the shared
  // « E-mails à envoyer » queue other specs read.
  test.beforeAll(async () => {
    property = await createProperty({ name: 'E2E Textes Gîte' });
    const client = await createClient({ firstName: 'Textes', lastName: 'Voyageur', email: 'textes@test.fr' });
    await createReservation({ propertyId: property.id, clientId: client.id, startDate: isoOffset(40), endDate: isoOffset(42), doubleBeds: 1 });
    previousEmail = setCompanySetting('companyEmail', COMPANY_EMAIL);
  });

  test.afterAll(() => {
    setCompanySetting('companyEmail', previousEmail || '');
  });

  test('rules 1–3, 13, 15: the arrival facts show in the J-2 preview, and a test reaches the mail catcher', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/properties/${property.id}?tab=sejour`);
    await page.getByLabel('Adresse', { exact: true }).fill('12 chemin des Prés E2E');
    await page.getByLabel('Accès (français)').fill('La clé est dans la boîte bleue.');
    const saved = page.waitForResponse((r) => r.url().includes('/arrival-facts') && r.request().method() === 'PUT');
    // The « Arrivée » block is saved by the page's own Enregistrer (texts spec rule 34).
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).first().click();
    expect((await saved).ok()).toBe(true);

    await page.goto(`/settings/emails/textes?propertyId=${property.id}#j2`);
    const preview = page.getByTestId('email-preview');
    await expect(preview).toContainText('Bonjour Textes,', { timeout: 10_000 });
    await expect(preview).toContainText('- Adresse : 12 chemin des Prés E2E');
    await expect(preview).toContainText('- La clé est dans la boîte bleue.');

    const before = fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).length : 0;
    await page.getByRole('button', { name: 'M’envoyer un test' }).click();
    await expect(page.getByText(`Envoyé à ${COMPANY_EMAIL}`)).toBeVisible();
    const mails = fs.readdirSync(OUTBOX).sort().slice(before).map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')));
    const sent = mails.find((m) => m.to === COMPANY_EMAIL);
    expect(sent.subject).toMatch(/^\[Test\] /);
    expect(sent.text).toContain('12 chemin des Prés E2E');
    // Rule 37: the test leaves as multipart/alternative, its HTML part derived from the same text.
    expect(sent.html).toContain('12 chemin des Prés E2E');
    expect(sent.mime).toMatch(/Content-Type: multipart\/alternative;/);

    // « Texte | HTML »: the HTML part shows in a sandboxed frame.
    await page.getByRole('button', { name: 'HTML', exact: true }).click();
    const frame = page.frameLocator('iframe[title="E-mail en HTML"]');
    await expect(frame.getByText('Bonjour Textes,')).toBeVisible();
    await page.getByRole('button', { name: 'Texte', exact: true }).click();
    await expect(preview).toContainText('Bonjour Textes,');
  });

  test('rules 16–17: export, then re-import with one changed row and one refused row', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/settings/emails/textes?propertyId=${property.id}#j2`);
    await expect(page.getByTestId('email-preview')).toContainText('Bonjour', { timeout: 10_000 });

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Exporter les textes' }).click();
    const file = testInfo.outputPath('textes.csv');
    await (await download).saveAs(file);
    const csv = fs.readFileSync(file, 'utf8');
    expect(csv.startsWith('﻿email;clé;description;français;english;texte par défaut (FR)')).toBe(true);

    const lines = csv.split('\r\n');
    // Rule 44 — the email column names the email by its purpose.
    const house = lines.findIndex((l) => l.startsWith('Accès et arrivée;text:house;'));
    const cleaning = lines.findIndex((l) => l.startsWith('Accès et arrivée;text:cleaning.included;'));
    lines[house] = 'Accès et arrivée;text:house;Dans le logement;Thé offert E2E.;;';
    lines[cleaning] = 'Accès et arrivée;text:cleaning.included;Ménage compris;Bonjour {{prenon}};;';
    const edited = testInfo.outputPath('textes-modifies.csv');
    fs.writeFileSync(edited, lines.join('\r\n'));

    await page.getByTestId('email-texts-file').setInputFiles(edited);
    const dialog = page.getByRole('dialog', { name: 'Importer les textes' });
    await expect(dialog.getByText('1 texte modifié, 1 refusé')).toBeVisible();
    await expect(dialog.getByText('Variable inconnue : {{prenon}}')).toBeVisible();
    await expect(dialog.getByRole('cell', { name: String(cleaning + 1), exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Enregistrer 1' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#text\\:house-fr')).toHaveValue('Thé offert E2E.');
    await expect(page.getByTestId('email-preview')).toContainText('Thé offert E2E.');
  });

  test('rule 45: a click on a sentence of the email opens its field; the email sent carries no tag', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/settings/emails/textes?propertyId=${property.id}#j2`);
    const preview = page.getByTestId('email-preview');
    await expect(preview).toContainText('Bonjour Textes,', { timeout: 10_000 });
    const sentence = preview.getByRole('button', { name: /La clé est dans la boîte bleue/ });
    await sentence.click();
    await expect(page.locator('#access\\:' + property.id + '-fr')).toBeFocused();
    await expect(sentence).toHaveAttribute('data-active', 'true');
    expect(await preview.innerText()).not.toMatch(/[\uE000-\uE002]/);
  });

  test('rules 53, 54, 57: a row of E-mails › Modèles opens its section, « Retour » leads back to Emails', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/emails');
    await page.getByRole('button', { name: 'Modifier les textes : Dates plus disponibles' }).click();
    await expect(page).toHaveURL(/\/settings\/emails\/textes#dates-taken$/);
    await expect(page.locator('#dates-taken').getByRole('button', { name: /Dates plus disponibles/ })).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: 'Retour' }).click();
    await expect(page).toHaveURL(/\/emails$/);
  });
});
