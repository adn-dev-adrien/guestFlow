// specs/site/site-outside-resource-booking.md rule 39 — the purchase block adopts the current terms version a TERMS_OUTDATED refusal names: the box is unticked, the server's sentence stays,
// the link points at the new version and the second order carries the new id.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { loadBlock, fillBilling } from './wordpressBookingFixtures';

const ASSETS = ['assets/voucher-code.js', 'assets/voucher-parts.js', 'assets/voucher-card.js'];
const OFFER = {
  available: true,
  brand: 'Domaine Solio',
  termsVersionId: 4,
  termsVersion: 1,
  validityMonths: 18,
  ideas: [],
  // The back of specs/gift-vouchers/gift-voucher-campaigns.md rule 66, reduced to what this suite reads: the card that names the first name only.
  back: {
    layout: { trimMm: { width: 105, height: 148 }, pt: {}, lines: {}, lineHeight: {} },
    texts: { title: 'BON CADEAU' },
    design: {
      layout: { trimMm: { width: 105, height: 148 }, pt: {}, lines: {}, lineHeight: {} },
      voucherLayout: { trimMm: { width: 105, height: 148 }, pt: {}, lines: {}, lineHeight: {} },
      texts: { title: 'BON CADEAU', subtitleRecipient: 'offert à {recipient}', subtitleSender: 'offert par {sender}', subtitle: 'offert par {sender} à {recipient}', codePlaceholder: 'XXXX', validUntil: '{date}', steps: [] },
    },
    companyName: 'Domaine Solio',
  },
  campaigns: [{
    slug: 'sejour', kind: 'lodging', title: 'Bon cadeau', validityMonths: 18, minAmountCents: 2000, maxAmountCents: 200000, ideas: [], termsVersionId: 4,
    back: { lineTemplate: '{amount}', validUntil: '' },
  }],
};

function setup({ order = () => ({ status: 201, body: { data: { orderId: 12, token: 'tok-12' } } }) } = {}) {
  document.body.innerHTML = '<div data-gf-gift-voucher></div>';
  const orders = [];
  const routes = (method, p, body) => {
    if (p === '/gift-vouchers/offer') return { status: 200, body: { data: OFFER } };
    if (p === '/gift-vouchers/orders') { orders.push(body); return order(body); }
    if (p === '/gift-vouchers/orders/12/pay') return { status: 200, body: { data: { paymentUrl: 'https://pay.example/12' } } };
    return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } };
  };
  const loaded = loadBlock('blocks/gift-voucher/view.js', { routes, assets: ASSETS });
  loaded.GF.voucherGo = vi.fn();
  return { ...loaded, orders };
}

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; window.location.hash = ''; });


const fillRest = () => {
  fireEvent.change(document.querySelector('input[type="email"]'), { target: { value: 'paul@example.test' } });
  fillBilling();
  fireEvent.click(document.querySelector('.gf-cgv-accept input'));
};

test('rule 39 — an outdated version is adopted unticked: the second order sends the new id', async () => {
  const outdated = {
    status: 400,
    body: {
      error: {
        code: 'TERMS_OUTDATED', message: 'Les conditions ont changé : relire et accepter la dernière version.', details: [{ field: 'terms', currentVersionId: 6, currentVersion: 2 }],
      },
    },
  };
  const { orders } = setup({ order: (body) => (body.termsVersionId === 6 ? { status: 201, body: { data: { orderId: 12, token: 'tok-12' } } } : outdated) });
  await screen.findByLabelText('Prénom');
  fireEvent.change(document.querySelector('.gf-gv-amount-input'), { target: { value: '100' } });
  fireEvent.input(document.querySelectorAll('.gf-gv-names input')[0], { target: { value: 'Marie' } });
  fireEvent.input(document.querySelectorAll('.gf-gv-names input')[1], { target: { value: 'Durand' } });
  fillRest();
  fireEvent.click(document.querySelector('.gf-gv-pay'));
  await waitFor(() => expect(orders.map((o) => o.termsVersionId)).toEqual([4]));
  await waitFor(() => expect(document.querySelector('.gf-cgv-accept input').checked).toBe(false));
  expect(document.body.textContent).toContain('Les conditions ont changé : relire et accepter la dernière version.');
  fireEvent.click(document.querySelector('.gf-cgv-accept input'));
  fireEvent.click(document.querySelector('.gf-gv-pay'));
  await waitFor(() => expect(orders.map((o) => o.termsVersionId)).toEqual([4, 6]));
});
