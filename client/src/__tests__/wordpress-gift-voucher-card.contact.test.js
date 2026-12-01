// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 18b — the site's back prints the company's « phone · email » under its identity, and the safe area leaves it its room;
// without a contact the foot keeps its single line.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { screen } from '@testing-library/react';
import { loadBlock } from './wordpressBookingFixtures';

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');
const ASSETS = ['assets/voucher-code.js', 'assets/voucher-parts.js', 'assets/voucher-card.js'];
const LAYOUT = {
  trimMm: { width: 105, height: 148 }, footerLineMm: 4, contactLineMm: 3.5, pt: { footer: 8, contact: 7 }, lines: {}, lineHeight: {},
};

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; window.location.hash = ''; });

async function cardWith(contact) {
  document.body.innerHTML = '<div data-gf-gift-voucher></div>';
  const offer = {
    available: true,
    brand: 'Domaine Solio',
    termsVersionId: 4,
    validityMonths: 18,
    ideas: [],
    back: {
      design: {
        layout: LAYOUT,
        voucherLayout: LAYOUT,
        texts: { title: 'BON CADEAU', recipient: 'Pour {name}', sender: 'de la part de {name}', codePlaceholder: 'XXXX', validUntil: '{date}', bullet: '•' },
      },
      companyName: 'Domaine Solio',
      identity: 'Domaine Solio · Satillieu · Ardèche',
      ...(contact ? { contact } : {}),
    },
    campaigns: [{
      slug: 'sejour', kind: 'lodging', title: 'Bon cadeau', validityMonths: 18, minAmountCents: 2000, maxAmountCents: 200000, ideas: [], termsVersionId: 4,
      back: { lineTemplate: '{amount}', validUntil: '' },
    }],
  };
  loadBlock('blocks/gift-voucher/view.js', {
    routes: (method, p) => (p === '/gift-vouchers/offer'
      ? { status: 200, body: { data: offer } }
      : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } }),
    assets: ASSETS,
  });
  await screen.findByLabelText('Prénom');
  return document.querySelector('.gf-verso');
}

test('rule 18b — the contact line sits under the identity, in the foot', async () => {
  const back = await cardWith('06 12 34 56 78 · contact@domainesolio.com');
  const lines = [...back.querySelectorAll('.gf-v-foot .gf-v-t')].map((n) => n.textContent);
  expect(lines).toEqual(['Domaine Solio · Satillieu · Ardèche', '06 12 34 56 78 · contact@domainesolio.com']);
  expect(back.style.getPropertyValue('--m-contact-line')).toBe('3.5');
});

test('rule 18b — without a contact the foot keeps one line and the safe area gives its room back', async () => {
  const back = await cardWith(null);
  expect(back.querySelectorAll('.gf-v-foot .gf-v-t')).toHaveLength(1);
  expect(back.style.getPropertyValue('--m-contact-line')).toBe('0');
});

test('rule 18b — the stylesheet reserves the contact line above the foot and draws it muted', () => {
  const css = read('assets/style.css');
  expect(css).toContain('var(--m-footer-line, 4) + var(--m-contact-line, 0) + 1.5');
  expect(css).toMatch(/\.gf-v-foot \.gf-v-contact \{[^}]*color: var\(--gfc-muted\)/);
});
