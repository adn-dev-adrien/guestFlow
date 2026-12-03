// specs/guest-app/guest-app-arrival-time.md rules 5-8, 12 and §6 — the hours the server lists on the slot grid (an early one with what it adds now), the hour the stay
// already has chosen first, « Après 20 h, appelez-nous » with the lodging's contacts, a free hour written at once, one send per double tap, and the offline say.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubApi } from './guestFixtures';
import {
  FREE_QUOTE, LISTING, arrivalRoutes, bodiesOf, openSheet,
} from './arrivalTimeFixtures';

afterEach(() => vi.restoreAllMocks());

describe('arrival sheet — the hours', () => {
  it('lists the server’s hours, the early ones with their amount, the stay’s own hour chosen', async () => {
    stubApi(arrivalRoutes());
    await openSheet();
    expect(screen.getByText('Arrivée comprise à partir de 16 h.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^14 h.*48,33 €/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^17 h.*Compris/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^16 h.*Compris/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Confirmer 16 h' })).toBeEnabled();
  });

  it('an early hour the stay already pays says so, never an amount of its own', async () => {
    const times = LISTING.times.map((e) => (e.time === '15:00' ? { ...e, surchargeLabel: null } : e));
    stubApi(arrivalRoutes({ 'GET /arrival-time': { ...LISTING, times } }));
    await openSheet();
    expect(screen.getByRole('button', { name: /^15 h.*Supplément déjà compté/ })).toBeInTheDocument();
  });

  it('the server’s notes show above the hours', async () => {
    stubApi(arrivalRoutes({ 'GET /arrival-time': { ...LISTING, notes: ['Logement disponible à partir de 14 h ce jour-là'] } }));
    await openSheet();
    expect(screen.getByText('Logement disponible à partir de 14 h ce jour-là')).toBeInTheDocument();
  });

  it('« Après 20 h, appelez-nous » comes from the last hour listed and shows the lodging’s contacts', async () => {
    stubApi(arrivalRoutes());
    await openSheet();
    expect(screen.getByText(/Après 20 h, appelez-nous\./)).toBeInTheDocument();
    expect(screen.queryByText('Claire Morel')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Nous contacter' }));
    expect(screen.getByText('Claire Morel')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Appeler/ })).toHaveAttribute('href', 'tel:0611223344');
  });

  it('no hour listed: the sheet says to call, nothing can be sent', async () => {
    stubApi(arrivalRoutes({ 'GET /arrival-time': { ...LISTING, current: '16:00', times: [] } }));
    await openSheet();
    expect(screen.getByText('Aucune heure n’est proposée dans l’application : appelez-nous.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choisir une heure' })).toBeDisabled();
  });

  it('a free hour is written at once, then /me is read again and the sheet closes', async () => {
    let me = 0;
    const { calls } = stubApi(arrivalRoutes({
      'GET /me': () => { me += 1; return arrivalRoutes()['GET /me']; },
      'POST /arrival-time/quote': FREE_QUOTE,
      'POST /arrival-time': { time: '17:00' },
    }));
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^17 h.*Compris/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 17 h' }));
    expect((await screen.findAllByText('Arrivée enregistrée : 17 h')).length).toBeGreaterThan(0);
    expect(bodiesOf(calls, 'POST', '/arrival-time')).toEqual([{ time: '17:00', payment: 'none', acceptedTotal: 0, expectedCurrent: '16:00' }]);
    expect(bodiesOf(calls, 'POST', '/arrival-time/quote')).toEqual([{ time: '17:00' }]);
    await waitFor(() => expect(me).toBeGreaterThan(1));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Heure d’arrivée' })).toBeNull());
  });

  it('a double tap sends once, with one Idempotency-Key', async () => {
    let release;
    const { fetchStub } = stubApi(arrivalRoutes({
      'POST /arrival-time/quote': FREE_QUOTE,
      'POST /arrival-time': { time: '17:00' },
    }));
    // Hold the save open by wrapping the stub's fetch.
    const inner = fetchStub.getMockImplementation();
    fetchStub.mockImplementation((url, init) => (String(url).endsWith('/arrival-time') && init && init.method === 'POST'
      ? new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, json: () => Promise.resolve({ data: { time: '17:00' } }) }); })
      : inner(url, init)));
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^17 h.*Compris/ }));
    const confirm = screen.getByRole('button', { name: 'Confirmer 17 h' });
    fireEvent.click(confirm);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    release();
    await screen.findAllByText('Arrivée enregistrée : 17 h');
    const saves = fetchStub.mock.calls.filter(([url, init]) => String(url).split('?')[0].endsWith('/arrival-time') && init.method === 'POST');
    expect(saves).toHaveLength(1);
    expect(saves[0][1].headers['Idempotency-Key']).toMatch(/^[A-Za-z0-9._:-]{8,100}$/);
  });

  it('offline: the button says the connection is needed and sends nothing', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    stubApi(arrivalRoutes());
    await openSheet();
    expect(screen.getByText('Connexion nécessaire')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmer 16 h' })).toBeDisabled();
  });
});
