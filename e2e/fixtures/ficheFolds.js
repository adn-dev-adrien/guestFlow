// A stored reservation's fiche opens folded (specs/reservations/reservation-fiche-declutter.md): these open what a spec needs to reach, and do nothing when it is already open.
const card = (page, title) => page.locator('.MuiCard-root').filter({ has: page.getByText(title, { exact: true }) }).first();

async function press(button) {
  if (await button.count()) await button.first().click();
}

export const openStay = (page) => press(card(page, 'Séjour').getByRole('button', { name: 'Modifier', exact: true }));
export const openParty = (page) => press(card(page, 'Voyageurs').getByRole('button', { name: 'Modifier', exact: true }));
export const openPriceFields = (page) => press(page.getByRole('button', { name: 'Ajuster le prix', exact: true }));
export const openOptions = (page) => press(page.getByRole('button', { name: /^Voir (les \d+ (autres|options)|l’autre|l’option)$/ }));
