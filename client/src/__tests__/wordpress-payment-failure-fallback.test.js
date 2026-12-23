// specs/site/payment-failure-fallback.md rules 1-6, 15 — the site keeps the form in the tab, restores it after the bank, and the failure pages offer a way on.
import { fireEvent, screen } from '@testing-library/react';
import { bookingContainer, catalogueRoutes, loadBlock } from './wordpressBookingFixtures';

const ASSETS = ['assets/voucher-code.js', 'assets/voucher-parts.js', 'assets/voucher-card.js'];
const OFFER = {
  available: true, brand: 'Domaine Solio', termsVersionId: 4, termsVersion: 1, validityMonths: 18, ideas: [],
  campaigns: [{ slug: 'sejour', kind: 'lodging', title: 'Bon cadeau', validityMonths: 18, minAmountCents: 2000, maxAmountCents: 200000, ideas: [], termsVersionId: 4, back: { lineTemplate: '{amount}', validUntil: '' } }],
};
const KEY = () => `gf_form:gift-voucher:${window.location.pathname}`;

async function mountVoucher(extra = () => null) {
  document.body.innerHTML = '<div data-gf-gift-voucher></div>';
  const routes = (method, p, body) => extra(method, p, body)
    || (p === '/gift-vouchers/offer' ? { status: 200, body: { data: OFFER } } : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } });
  const loaded = loadBlock('blocks/gift-voucher/view.js', { routes, assets: ASSETS });
  return loaded;
}

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; window.location.hash = ''; window.history.pushState({}, '', '/'); });

test('rules 1, 2 — the voucher form is saved as it is filled and comes back on the next visit, the terms left unticked', async () => {
  await mountVoucher();
  fireEvent.input(await screen.findByLabelText('Prénom'), { target: { value: 'Camille' } });
  const saved = JSON.parse(window.sessionStorage.getItem(KEY()));
  expect(saved.recipient).toBe('Camille');
  expect(JSON.stringify(saved)).not.toMatch(/terms|cgv/i);

  document.body.innerHTML = '';
  await mountVoucher();
  expect((await screen.findByLabelText('Prénom')).value).toBe('Camille');
});

test('rules 1, 3 — a refused or corrupt storage keeps nothing and never breaks the form; a kept form of another campaign is ignored', async () => {
  window.sessionStorage.setItem(KEY(), '{not json');
  await mountVoucher();
  expect((await screen.findByLabelText('Prénom')).value).toBe('');

  document.body.innerHTML = '';
  window.sessionStorage.setItem(KEY(), JSON.stringify({ slug: 'closed-campaign', recipient: 'Zoé', amount: '50' }));
  await mountVoucher();
  expect((await screen.findByLabelText('Prénom')).value).toBe('');
});

test('rules 5, 6 — a failed voucher payment offers « Réessayer le paiement » and « Envoyer ma demande »', async () => {
  window.history.pushState({}, '', '/bon-cadeau/?gf_voucher=12&gf_token=tok');
  await mountVoucher((method, p) => (p.startsWith('/gift-vouchers/orders/12') ? { status: 200, body: { data: { state: 'failed' } } } : null));
  expect(await screen.findByText('Réessayer le paiement')).toBeTruthy();
  expect(screen.getByText('Envoyer ma demande')).toBeTruthy();
});

test('rule 15 — an expired stay link points to the request and offers « Reprendre ma réservation » to the form', async () => {
  vi.useFakeTimers();
  window.history.pushState({}, '', '/la-granja/?gf_payment=22299&gf_token=tok');
  bookingContainer({ payOnline: true });
  loadBlock('blocks/booking/view.js', {
    routes: catalogueRoutes((method, p) => (p === '/booking-requests/22299/status' ? { status: 200, body: { data: { status: 'expired' } } } : null)),
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(screen.getByText(/Votre demande est toujours là/)).toBeTruthy();
  expect(screen.getByText('Reprendre ma réservation')).toBeTruthy();
  vi.useRealTimers();
});

test('rule 4 — the kept form is erased once the payment is confirmed', async () => {
  vi.useFakeTimers();
  window.history.pushState({}, '', '/la-granja/?gf_payment=22299&gf_token=tok');
  window.sessionStorage.setItem('gf_form:booking:/la-granja/', JSON.stringify({ property: 1, firstName: 'Camille' }));
  bookingContainer({ payOnline: true });
  loadBlock('blocks/booking/view.js', {
    routes: catalogueRoutes((method, p) => (p === '/booking-requests/22299/status'
    // date-literal-ok: a fixed stay in the fake answer, compared with nothing
      ? { status: 200, body: { data: { status: 'confirmed', propertyName: 'La Granja', startDate: '2027-05-10', endDate: '2027-05-14', totalStayPrice: 455.36 } } } : null)),
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(window.sessionStorage.getItem('gf_form:booking:/la-granja/')).toBeNull();
  vi.useRealTimers();
});
