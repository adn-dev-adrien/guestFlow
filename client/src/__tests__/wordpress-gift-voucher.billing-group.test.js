// specs/accounting/sale-invoice-billing-address.md rules 3, 4, 15 — the site's « Facturation » group: its English texts, its postcode / city row, and the forms that keep their fields.
import fs from 'node:fs';
import path from 'node:path';
import { screen } from '@testing-library/react';
import { loadBlock } from './wordpressBookingFixtures';

const PLUGIN = path.resolve(__dirname, '../../../integrations/wordpress/guestflow-booking');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');
const ASSETS = ['assets/voucher-code.js', 'assets/voucher-parts.js', 'assets/voucher-card.js'];
const OFFER = {
  available: true, brand: 'Domaine Solio', termsVersionId: 4, termsVersion: 1, validityMonths: 18, ideas: [],
  campaigns: [{ slug: 'sejour', kind: 'lodging', title: 'Bon cadeau', validityMonths: 18, minAmountCents: 2000, maxAmountCents: 200000, ideas: [], termsVersionId: 4, back: { lineTemplate: '{amount}', validUntil: '' } }],
};

async function mount() {
  document.body.innerHTML = '<div data-gf-gift-voucher></div>';
  const routes = (method, p) => (p === '/gift-vouchers/offer' ? { status: 200, body: { data: OFFER } } : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } });
  loadBlock('blocks/gift-voucher/view.js', { routes, assets: ASSETS });
  await screen.findByLabelText('Prénom');
}

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; window.location.hash = ''; });

test('rule 3 — the English page has the group: every text is declared in class-gf-blocks.php and translated in the en_GB catalogue', () => {
  const php = read('includes/class-gf-blocks.php');
  const po = read('languages/guestflow-booking-en_GB.po');
  const english = { Facturation: 'Billing', 'Nom et prénom': 'Full name', Adresse: 'Address', 'Code postal': 'Postcode', Ville: 'City', Pays: 'Country' };
  Object.entries(english).forEach(([french, en]) => {
    expect(php).toContain(`__('${french}', 'guestflow-booking')`);
    expect(po).toContain(`msgid "${french}"\nmsgstr "${en}"`);
  });
});

test('rule 4 — the group stacks its fields; the postcode and the city share one row, one third and two thirds, from 480 px', async () => {
  await mount();
  const row = document.querySelector('.gf-gv-billing .gf-gv-postcity');
  expect(row.children).toHaveLength(2);
  const labels = [...row.querySelectorAll('label')].map((l) => l.textContent);
  expect(labels).toEqual(['Code postal', 'Ville']);
  const css = read('assets/style.css');
  expect(css).toMatch(/\.gf-gv-postcity\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  expect(css).toMatch(/@container gf-host \(min-width: 480px\)\s*\{\s*\.gf-gv-postcity\s*\{\s*grid-template-columns:\s*1fr 2fr/);
});

test('rule 15 — no other form of the site carries the group, and the desk voucher form of the app has none', () => {
  const blocks = path.join(PLUGIN, 'blocks');
  fs.readdirSync(blocks).filter((dir) => dir !== 'gift-voucher').forEach((dir) => {
    const file = path.join(blocks, dir, 'view.js');
    if (fs.existsSync(file)) expect(fs.readFileSync(file, 'utf8')).not.toMatch(/gvBill|gf-gv-billing/);
  });
  const desk = path.resolve(__dirname, '../plugins/gift-vouchers');
  const sources = fs.readdirSync(desk).filter((f) => /\.jsx?$/.test(f)).map((f) => fs.readFileSync(path.join(desk, f), 'utf8')).join('\n');
  expect(sources).not.toMatch(/gf-gv-billing|invoiceBilling|billing:/);
});
