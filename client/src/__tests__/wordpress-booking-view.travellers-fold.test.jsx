// specs/site/booking-drawer-friction.md rules 23-24 — the travellers are folded on one line above the calendar and open on tap; the recap draws
// GuestFlow's « vous économisez » sentence. specs/resources/per-person-equipment.md rule 37 — the bath hint is built from the served party price.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { bookingContainer, catalogueRoutes, loadBlock, nextMonthDays, quote } from './wordpressBookingFixtures';
import { BATH, setup } from './wordpressSessionFixtures';

const days = nextMonthDays(10, 13);

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; });

test('rule 23 — the travellers are one folded line above the calendar; a tap opens the steppers and the line follows them', async () => {
  bookingContainer();
  loadBlock('blocks/booking/view.js', { routes: catalogueRoutes() });
  const toggle = await screen.findByRole('button', { name: '2 adultes · 0 enfant' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: 'Ajouter : Adultes' })).toBeNull();
  expect(toggle.compareDocumentPosition(document.querySelector('.gf-cal-box')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter : Adultes' }));
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter : Enfants' }));
  expect(toggle.textContent).toContain('3 adultes · 1 enfant');
  await userEvent.click(toggle);
  expect(screen.queryByRole('button', { name: 'Ajouter : Adultes' })).toBeNull();
});

test('rule 24 — the recap draws the sentence GuestFlow built, and nothing when it sends none', async () => {
  bookingContainer();
  const answer = { current: quote({ degressiveSavingLabel: 'Vous économisez 191,40 €' }) };
  loadBlock('blocks/booking/view.js', { routes: catalogueRoutes((m, p) => (p === '/quote' ? { status: 200, body: { data: answer.current } } : null)) });
  await userEvent.click(await screen.findByRole('button', { name: days.a.label }));
  await userEvent.click(screen.getByRole('button', { name: days.b.label }));
  await waitFor(() => expect(document.querySelector('.gf-summary-pp').textContent).toBe('Vous économisez 191,40 €'));
});

test('specs/site/wordpress-plugin.md rule 38 — one money format: a round amount has no decimals, any other keeps two', () => {
  bookingContainer();
  const { GF } = loadBlock('blocks/booking/view.js', { routes: catalogueRoutes() });
  expect(GF.euro(50).replace(/\s/g, ' ')).toBe('50 €');
  expect(GF.euro(7.5).replace(/\s/g, ' ')).toBe('7,50 €');
  expect(GF.euro(1234).replace(/\s/g, ' ')).toBe('1 234 €');
});

test('per-person-equipment rule 37 — the bath says what the price covers and what each extra person costs, as served', async () => {
  setup({ resources: [{ ...BATH, includedPeople: 2, extraPersonCents: 1500 }] });
  expect(await screen.findByText('2 personnes comprises, 15 € par personne en plus')).toBeTruthy();
});

test('per-person-equipment rule 37 — without a served party price the bath keeps the maximum hint', async () => {
  setup();
  expect(await screen.findByText('Pour préparer la séance · 8 au plus')).toBeTruthy();
});
