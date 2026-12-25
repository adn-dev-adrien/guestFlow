// A stored reservation's fiche opens folded (specs/reservations/reservation-fiche-declutter.md): these open what a spec needs to reach, and do nothing when it is already open.
const card = (page, title) => page.locator('.MuiCard-root').filter({ has: page.getByText(title, { exact: true }) }).first();

// A fold is only there once the fiche is loaded: the ledger comes with it.
async function press(page, button) {
  await page.getByTestId('ledger').waitFor({ timeout: 15_000 });
  if (await button.count()) await button.first().click();
}

export const openStay = (page) => press(page, card(page, 'Séjour').getByRole('button', { name: 'Modifier', exact: true }));
export const openParty = (page) => press(page, card(page, 'Voyageurs').getByRole('button', { name: 'Modifier', exact: true }));
export const openPriceFields = (page) => press(page, page.getByRole('button', { name: 'Ajuster le prix', exact: true }));
export async function openOptions(page) {
  const closed = page.getByRole('button', { name: /^Voir (les \d+ (autres|options)|l’autre|l’option)$/ });
  await closed.or(page.getByRole('button', { name: 'Réduire', exact: true })).first().waitFor({ timeout: 15_000 });
  await press(page, closed);
}
