// specs/guest-app/guest-app-early-late-booking.md rules 6-12 and §6 — « Vos horaires »: two unfolding pickers (the server's hours and prices), the quote under them at once on each
// change, one button (« Réserver · total » or « Enregistrer »), a free change written at once, one send per double tap, the offline say.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubApi } from './guestFixtures';
import {
  FREE_QUOTE, LISTING, LISTING_BOTH, PAID_QUOTE, arrivalRoutes, bodiesOf, chooseHour, openSheet,
} from './arrivalTimeFixtures';

afterEach(() => vi.restoreAllMocks());

describe('« Vos horaires » — the pickers and the quote', () => {
  it('shows the stay’s own hour in a folded field, the list unfolds with the server’s prices, the footnote stays under', async () => {
    stubApi(arrivalRoutes());
    await openSheet();
    const field = screen.getByRole('button', { name: 'Arrivée : 16 h' });
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Les heures hors forfait sont facturées à la nuitée entière.')).toBeInTheDocument();
    fireEvent.click(field);
    expect(screen.getByRole('option', { name: /^14 h.*\+ 48,33 €/ })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('option', { name: /^16 h.*Incluse/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: /^Départ :/ })).toBeNull();
  });

  it('one list open at a time: unfolding the departure folds the arrival', async () => {
    stubApi(arrivalRoutes({ 'GET /arrival-time': LISTING_BOTH }));
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Arrivée : 16 h' }));
    expect(screen.getByRole('listbox', { name: 'Arrivée' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Départ : 11 h' }));
    expect(screen.queryByRole('listbox', { name: 'Arrivée' })).toBeNull();
    expect(screen.getByRole('listbox', { name: 'Départ' })).toBeInTheDocument();
  });

  it('a paying hour: the server’s quote shows under the pickers at once, the button carries the total', async () => {
    const { calls } = stubApi(arrivalRoutes({ 'POST /arrival-time/quote': PAID_QUOTE }));
    await openSheet();
    await chooseHour('Arrivée', '14 h');
    expect(await screen.findByRole('button', { name: 'Réserver · 48,33 €' })).toBeEnabled();
    expect(screen.getByText('Arrivée · 14 h')).toBeInTheDocument();
    expect(bodiesOf(calls, 'POST', '/arrival-time/quote')).toEqual([{ time: '14:00' }]);
  });

  it('both hours are quoted and saved together', async () => {
    const quote = { ...PAID_QUOTE, total: 78.33, totalLabel: '78,33 €', lines: [...PAID_QUOTE.lines, { key: 'departure', label: 'Départ · 12 h', amount: 30, amountLabel: '30 €' }] };
    const { calls } = stubApi(arrivalRoutes({ 'GET /arrival-time': LISTING_BOTH, 'POST /arrival-time/quote': quote, 'POST /arrival-time': { orderId: 7 } }));
    await openSheet();
    await chooseHour('Arrivée', '14 h');
    await chooseHour('Départ', '12 h');
    fireEvent.click(await screen.findByRole('button', { name: 'Réserver · 78,33 €' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Accepter et payer · 78,33 €/ }));
    await waitFor(() => expect(bodiesOf(calls, 'POST', '/arrival-time')).toHaveLength(1));
    expect(bodiesOf(calls, 'POST', '/arrival-time')[0]).toEqual({
      time: '14:00', checkOutTime: '12:00', expectedCurrent: { time: '16:00', checkOutTime: '11:00' }, payment: 'card', acceptedTotal: 78.33,
    });
  });

  it('a free hour is written at once, then /me is read again and the sheet closes', async () => {
    let me = 0;
    const { calls } = stubApi(arrivalRoutes({
      'GET /me': () => { me += 1; return arrivalRoutes()['GET /me']; },
      'POST /arrival-time/quote': FREE_QUOTE,
      'POST /arrival-time': { time: '17:00' },
    }));
    await openSheet();
    await chooseHour('Arrivée', '17 h');
    fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
    expect((await screen.findAllByText('Horaires enregistrés.')).length).toBeGreaterThan(0);
    expect(bodiesOf(calls, 'POST', '/arrival-time')).toEqual([{ time: '17:00', expectedCurrent: { time: '16:00' }, payment: 'none', acceptedTotal: 0 }]);
    await waitFor(() => expect(me).toBeGreaterThan(1));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Vos horaires' })).toBeNull());
  });

  it('an hour already saved and unchanged cannot be saved again', async () => {
    stubApi(arrivalRoutes({ 'GET /arrival-time': { ...LISTING, answered: true } }));
    await openSheet();
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  });

  it('the arrival locked (full night): the sentence replaces the field; the departure picker stays', async () => {
    const listing = { ...LISTING_BOTH, arrival: { ...LISTING.arrival, locked: 'Arrivée à 13 h : nuit entière, non modifiable.', times: [] } };
    stubApi(arrivalRoutes({ 'GET /arrival-time': listing }));
    await openSheet();
    expect(screen.getByText('Arrivée à 13 h : nuit entière, non modifiable.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Arrivée :/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Départ : 11 h' })).toBeInTheDocument();
  });

  it('a double tap sends once, with one Idempotency-Key', async () => {
    let release;
    const { fetchStub } = stubApi(arrivalRoutes({ 'POST /arrival-time/quote': FREE_QUOTE, 'POST /arrival-time': { time: '17:00' } }));
    const inner = fetchStub.getMockImplementation();
    fetchStub.mockImplementation((url, init) => (String(url).endsWith('/arrival-time') && init && init.method === 'POST'
      ? new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, json: () => Promise.resolve({ data: { time: '17:00' } }) }); })
      : inner(url, init)));
    await openSheet();
    await chooseHour('Arrivée', '17 h');
    const save = await screen.findByRole('button', { name: 'Enregistrer' });
    fireEvent.click(save);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    fireEvent.click(save);
    fireEvent.click(save);
    release();
    await screen.findAllByText('Horaires enregistrés.');
    const saves = fetchStub.mock.calls.filter(([url, init]) => String(url).split('?')[0].endsWith('/arrival-time') && init.method === 'POST');
    expect(saves).toHaveLength(1);
    expect(saves[0][1].headers['Idempotency-Key']).toMatch(/^[A-Za-z0-9._:-]{8,100}$/);
  });

  it('offline: the button says the connection is needed and sends nothing', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    stubApi(arrivalRoutes());
    await openSheet();
    expect(screen.getByText('Connexion nécessaire')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  });
});
