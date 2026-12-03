// specs/guest-app/guest-app-arrival-time.md rules 11-16, 18 and §6 — an early hour opens the surcharge step in the same sheet: the old and new hours, the server's amount, the
// non-refundable notice, the app's one PaymentChoice (the card first), the terms when owed, a way back; the card goes to the provider's link, the note writes at once.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubApi } from './guestFixtures';
import {
  LISTING, PAID_QUOTE, arrivalRoutes, bodiesOf, openSheet,
} from './arrivalTimeFixtures';

afterEach(() => vi.unstubAllGlobals());

const routes = (over = {}) => arrivalRoutes({ 'POST /arrival-time/quote': PAID_QUOTE, 'POST /arrival-time': { time: '14:00' }, ...over });
const chooseEarly = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^14 h.*48,33 €/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
  await screen.findByRole('heading', { name: 'Arrivée anticipée' });
};

describe('arrival sheet — the surcharge step', () => {
  it('shows the old and new hours, the server’s amount and the non-refundable notice, the card first and selected', async () => {
    stubApi(routes());
    await openSheet();
    await chooseEarly();
    const sum = screen.getByText('Heure prévue').closest('.sum');
    expect(within(sum).getByText('16 h')).toBeInTheDocument();
    expect(within(sum).getByText('14 h')).toBeInTheDocument();
    expect(within(sum).getByText('48,33 €')).toBeInTheDocument();
    expect(screen.getByText('Supplément non remboursable, même en cas d’arrivée plus tardive.')).toBeInTheDocument();
    const [first, second] = screen.getAllByRole('radio');
    expect(first).toHaveTextContent('Payer par carte');
    expect(first).toHaveAttribute('aria-checked', 'true');
    expect(second).toHaveTextContent('À payer à l’arrivée');
    expect(screen.getByRole('button', { name: 'Accepter et payer · 48,33 €' })).toBeEnabled();
  });

  it('the card: the quote’s amount is the one accepted, then the app goes to the provider’s link', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { calls } = stubApi(routes({ 'POST /arrival-time': { orderId: 41, paymentUrl: 'https://pay.example.test/l/arrival' } }));
    await openSheet();
    await chooseEarly();
    fireEvent.click(screen.getByRole('button', { name: 'Accepter et payer · 48,33 €' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.test/l/arrival'));
    expect(bodiesOf(calls, 'POST', '/arrival-time')).toEqual([{ time: '14:00', payment: 'card', acceptedTotal: 48.33, expectedCurrent: '16:00' }]);
    expect(screen.getByRole('button', { name: 'Accepter et payer · 48,33 €' })).toBeDisabled();
  });

  it('the note: the server’s words, written at once, /me read again', async () => {
    const { calls } = stubApi(routes());
    await openSheet();
    await chooseEarly();
    fireEvent.click(screen.getByRole('radio', { name: /À payer à l’arrivée/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Accepter · 48,33 €' }));
    expect((await screen.findAllByText('Arrivée enregistrée : 14 h')).length).toBeGreaterThan(0);
    expect(bodiesOf(calls, 'POST', '/arrival-time')).toEqual([{ time: '14:00', payment: 'note', acceptedTotal: 48.33, expectedCurrent: '16:00' }]);
    expect(calls.filter((c) => c.path === '/me').length).toBeGreaterThan(1);
  });

  it('no active provider: the note is stated, not offered', async () => {
    stubApi(routes({ 'POST /arrival-time/quote': { ...PAID_QUOTE, canCard: false } }));
    await openSheet();
    await chooseEarly();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('button', { name: 'Accepter · 48,33 €' })).toBeEnabled();
  });

  it('the terms owed are ticked before accepting, and sent as accepted', async () => {
    const terms = { activity: 'resource', label: 'Bain nordique et activités', versionId: 7, url: '/terms/resource' };
    const { calls } = stubApi(routes({ 'POST /arrival-time/quote': { ...PAID_QUOTE, termsRequired: [terms] } }));
    await openSheet();
    await chooseEarly();
    const accept = screen.getByRole('button', { name: 'Accepter et payer · 48,33 €' });
    expect(accept).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(accept).toBeEnabled();
    fireEvent.click(screen.getByRole('radio', { name: /À payer à l’arrivée/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Accepter · 48,33 €' }));
    await waitFor(() => expect(bodiesOf(calls, 'POST', '/arrival-time')).toHaveLength(1));
    expect(bodiesOf(calls, 'POST', '/arrival-time')[0].acceptedTerms).toEqual([{ activity: 'resource', versionId: 7 }]);
  });

  it('the way back returns to the hours with the choice kept, nothing sent', async () => {
    const { calls } = stubApi(routes());
    await openSheet();
    await chooseEarly();
    fireEvent.click(screen.getByRole('button', { name: 'Revenir' }));
    expect(await screen.findByRole('button', { name: /^14 h.*48,33 €/ })).toHaveAttribute('aria-pressed', 'true');
    expect(bodiesOf(calls, 'POST', '/arrival-time')).toEqual([]);
  });

  it('a hour that is no surcharge now (already paid) goes straight to the save', async () => {
    const times = LISTING.times.map((e) => (e.time === '15:00' ? { ...e, surchargeLabel: null } : e));
    const { calls } = stubApi(routes({
      'GET /arrival-time': { ...LISTING, times },
      'POST /arrival-time/quote': { ...PAID_QUOTE, time: '15:00', timeLabel: '15 h', total: 0, totalLabel: '0 €', canCard: false, canNote: false, nonRefundableNotice: null },
      'POST /arrival-time': { time: '15:00' },
    }));
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^15 h.*Supplément déjà compté/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 15 h' }));
    await waitFor(() => expect(bodiesOf(calls, 'POST', '/arrival-time')).toEqual([{ time: '15:00', payment: 'none', acceptedTotal: 0, expectedCurrent: '16:00' }]));
  });

  it('the standing deliveries the hour change moved are said in the toast, after the saved hour', async () => {
    stubApi(routes({ 'POST /arrival-time': { time: '14:00', notes: ['Livraison décalée au ven. 4 déc., 19 h'] } }));
    await openSheet();
    await chooseEarly();
    fireEvent.click(screen.getByRole('radio', { name: /À payer à l’arrivée/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Accepter · 48,33 €' }));
    expect((await screen.findAllByText('Arrivée enregistrée : 14 h Livraison décalée au ven. 4 déc., 19 h')).length).toBeGreaterThan(0);
  });
});
