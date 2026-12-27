// specs/gift-vouchers/gift-voucher-night-at-the-domain.md rules 2, 5-9 — the lodging voucher explains the free amount, « Pour se repérer » shows one
// thumbnail card per priced lodging (the server's `fromCents`, never computed here), a click fills the amount, the chooser reads « Montant libre · à partir de X »,
// and the link to the session page stays under a bath voucher only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { loadBlock } from './wordpressBookingFixtures';

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

const ASSETS = ['assets/voucher-code.js', 'assets/voucher-parts.js', 'assets/voucher-card.js'];
const VIEW = 'blocks/gift-voucher/view.js';
const SESSION_PAGE = 'https://site.example/reserver-une-seance/';

const IDEAS = [
  {
    label: "L'Estiva", propertyId: 2, nights: 1, fromCents: 18494, amounts: [{ label: 'À partir de', amountCents: 18494 }],
  },
  {
    label: 'La Granja', propertyId: 3, nights: 2, fromCents: 64300, amounts: [{ label: 'Basse', amountCents: 64300 }, { label: 'Haute', amountCents: 90000 }],
  },
];
const lodging = (over = {}) => ({
  slug: 'sejour', kind: 'lodging', title: 'Une nuit au domaine', validityMonths: 18, minAmountCents: 2000, maxAmountCents: 200000, fromCents: 18494, ideas: IDEAS, termsVersionId: 4, ...over,
});
const BATH = {
  slug: 'bain-jour',
  kind: 'resource',
  title: 'Un bain nordique',
  validityMonths: 12,
  contents: [{ kind: 'session', label: 'Bain nordique', detail: '2 h en journée', qty: 1 }],
  addOns: [],
  extraTime: { maxMinutes: 0, stepMinutes: 60, prices: [] },
  totalCents: 10900,
  termsVersionId: 9,
};
const offerOf = (campaigns) => ({
  available: true, brand: 'Domaine Solio', termsVersionId: 4, minAmountCents: 2000, maxAmountCents: 200000, validityMonths: 18, ideas: [], campaigns,
});

function setup(campaigns, { images, config = {} } = {}) {
  const attr = images ? ` data-idea-images='${JSON.stringify(images)}'` : '';
  document.body.innerHTML = `<div data-gf-gift-voucher${attr}></div>`;
  const routes = (method, p) => {
    if (p === '/gift-vouchers/offer') return { status: 200, body: { data: offerOf(campaigns) } };
    if (p === '/gift-vouchers/offer/price') return { status: 200, body: { data: { lines: [], totalCents: 10900, extrasCents: 0, vat: [] } } };
    return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } };
  };
  return loadBlock(VIEW, { routes, assets: ASSETS, config });
}

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; window.location.hash = ''; });

test('rule 2: a lodging campaign is explained — a free amount for a night or more, the validity kept', async () => {
  setup([lodging()]);
  expect(await screen.findByText(/Un montant libre, à valoir sur une nuit ou plus, dans le logement et aux dates de son choix\. Valable 18 mois, en une ou plusieurs fois\./)).toBeTruthy();
});

test('rule 5: one card per priced lodging, in order — label, the length, « à partir de » the server’s price', async () => {
  setup([lodging()]);
  await screen.findByText('La Granja');
  const cards = [...document.querySelectorAll('.gf-gv-thumb')];
  expect(cards).toHaveLength(2);
  expect(cards.map((c) => c.querySelector('.gf-gv-thumb-name').textContent)).toEqual(["L'Estiva", 'La Granja']);
  const meta = cards.map((c) => c.querySelector('.gf-gv-thumb-meta').textContent.replace(/\s/g, ' '));
  expect(meta[0]).toMatch(/^la nuit · à partir de 184,94 €$/);
  expect(meta[1]).toMatch(/^2 nuits · à partir de 643 €$/);
  expect(document.querySelector('.gf-gv-chip')).toBeNull();
  expect(screen.getByText('Prix indicatifs, susceptibles d’évoluer.')).toBeTruthy();
});

test('rule 6: the photo chosen in the block shows on its lodging, and a lodging without one is the text alone', async () => {
  setup([lodging()], { images: { 2: { url: 'https://site.example/estiva.jpg', alt: '' } } });
  await screen.findByText('La Granja');
  const [estiva, granja] = [...document.querySelectorAll('.gf-gv-thumb')];
  expect(estiva.querySelector('img').getAttribute('src')).toBe('https://site.example/estiva.jpg');
  expect(granja.querySelector('img')).toBeNull();
});

test('rule 7: a click fills the amount with the card’s price and presses it; editing by hand releases it', async () => {
  setup([lodging()]);
  await screen.findByText('La Granja');
  const [estiva, granja] = [...document.querySelectorAll('.gf-gv-thumb')];
  const amount = document.querySelector('.gf-gv-amount-input');
  fireEvent.click(granja);
  expect(amount.value).toBe('643');
  expect(granja.getAttribute('aria-pressed')).toBe('true');
  expect(estiva.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(estiva);
  expect(amount.value).toBe('184,94');
  expect(estiva.getAttribute('aria-pressed')).toBe('true');
  fireEvent.input(amount, { target: { value: '200' } });
  expect(estiva.getAttribute('aria-pressed')).toBe('false');
  expect(granja.getAttribute('aria-pressed')).toBe('false');
});

test('rule 5: an older GuestFlow (no fromCents) keeps the per-season chips', async () => {
  const legacy = IDEAS.map(({ fromCents, propertyId, nights, ...rest }) => rest);
  setup([lodging({ fromCents: undefined, ideas: legacy })]);
  await screen.findByText('Basse · 643 €');
  expect(document.querySelector('.gf-gv-thumb')).toBeNull();
  expect(document.querySelectorAll('.gf-gv-chip')).toHaveLength(3);
});

test('rule 8: chooser and switcher read « Montant libre · à partir de X » (X the accepted minimum, never the cheapest idea stay), and « Montant au choix » with no minimum served', async () => {
  setup([lodging(), BATH]);
  const card = await screen.findByText('Montant libre · à partir de 20 €');
  expect(card.closest('.gf-gv-offer').dataset.slug).toBe('sejour');
  fireEvent.click(document.querySelector('.gf-gv-offer[data-slug="bain-jour"]'));
  await screen.findByText('Le bon comprend');
  expect(document.querySelector('.gf-gv-switch-opt[data-slug="sejour"]').textContent.replace(/\s/g, ' ')).toContain('Montant libre · à partir de 20 €'.replace(/\s/g, ' '));
  document.body.innerHTML = '<div data-gf-gift-voucher></div>';
  setup([lodging({ fromCents: null, ideas: [], minAmountCents: null }), BATH]);
  expect(await screen.findByText('Montant au choix')).toBeTruthy();
});

test('rule 9: the link to the session page shows under a bath voucher only, never under a lodging voucher', async () => {
  setup([lodging()], { config: { sessionPageUrl: SESSION_PAGE } });
  await screen.findByText('La Granja');
  expect(screen.queryByText('Réserver votre séance')).toBeNull();
  document.body.innerHTML = '<div data-gf-gift-voucher></div>';
  setup([BATH], { config: { sessionPageUrl: SESSION_PAGE } });
  const link = await screen.findByText('Réserver votre séance');
  expect(link.getAttribute('href')).toBe(SESSION_PAGE);
  expect(link.closest('.gf-gv-uselink').textContent).toContain('Vous avez reçu un bon cadeau ?');
  const pay = document.querySelector('.gf-gv-pay');
  expect(pay.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('rule 6: the block carries the photos as an attribute, the page gets them escaped and keyed by property', () => {
  expect(JSON.parse(read('blocks/gift-voucher/block.json')).attributes.ideaImages).toEqual({ type: 'object', default: {} });
  const render = read('blocks/gift-voucher/render.php');
  expect(render).toContain('data-idea-images');
  expect(render).toContain('esc_url_raw');
  expect(render).toContain('esc_attr');
  expect(read('blocks/gift-voucher/editor.js')).toContain('/guestflow/v1/properties');
  expect(read('includes/class-gf-blocks.php')).toMatch(/'wp-block-editor', 'wp-i18n', 'wp-api-fetch'/);
});

test('rules 5-7: the cards are 44 px buttons in two columns of at most 148 px, with a focus ring and calm motion', () => {
  const css = read('assets/style.css');
  expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 148px))');
  expect(css).toMatch(/\.gf-gv-thumb \{[^}]*min-height: 44px/);
  expect(css).toMatch(/\.gf-gv-thumb img \{[^}]*aspect-ratio: 4 \/ 3[^}]*border-radius: 7px/);
  expect(css).toContain('.gf-gv-thumb:focus-visible');
  expect(css).toMatch(/prefers-reduced-motion: reduce\) \{[\s\S]*\.gf-gv-thumb:active \{ transform: none/);
});
