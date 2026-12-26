// specs/guest-app/guest-app-ev-charging.md rules 14-16 — « Recharge »: the idle page (price + « demandez-nous »), the charge in progress, the stale reading,
// the past charges and their payment, and the home's card.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const ME = {
  ...ME_STAY,
  modules: [...(ME_STAY.modules || []), { key: 'evCharging' }],
  tiles: [...ME_STAY.tiles, { key: 'evCharging', label: 'Recharge', order: 4 }],
};
const IDLE = { pricePerKwh: 0.35, priceLabel: '0,35 € / kWh', activateText: 'Demandez-nous pour brancher votre véhicule.', active: null, past: [] };
const ACTIVE = {
  ...IDLE,
  active: {
    sinceLabel: 'depuis 14 h 02', energyLabel: '12,3 kWh', amountLabel: '4,31 €', priceLabel: '0,35 € / kWh', stateLabel: 'En charge', stale: false, readLabel: 'Relevé à 15 h 40',
  },
};
const NOTE = { due: { lines: [], total: 0, totalLabel: '0 €' }, paid: { lines: [], total: 0, totalLabel: '0 €' }, payable: { amount: 4.31, amountLabel: '4,31 €' } };

afterEach(() => vi.unstubAllGlobals());

describe('« Recharge »', () => {
  it('rule 14: not the payer — the price and « demandez-nous »', async () => {
    stubApi(baseRoutes({ 'GET /me': ME, 'GET /ev-charging': IDLE, 'GET /note': NOTE }));
    renderApp('/recharge');
    expect(await screen.findByText('0,35 € / kWh')).toBeInTheDocument();
    expect(screen.getByText('Demandez-nous pour brancher votre véhicule.')).toBeInTheDocument();
  });

  it('rule 15: the charge in progress shows its amount, kWh and the reading time', async () => {
    stubApi(baseRoutes({ 'GET /me': ME, 'GET /ev-charging': ACTIVE, 'GET /note': NOTE }));
    renderApp('/recharge');
    const live = await screen.findByRole('region', { name: 'Recharge' });
    expect(within(live).getByText('4,31 €')).toBeInTheDocument();
    expect(within(live).getByText('12,3 kWh')).toBeInTheDocument();
    expect(within(live).getByText('Relevé à 15 h 40')).toBeInTheDocument();
  });

  it('rule 16: a finished charge still due offers « Régler maintenant · X € » through the note link', async () => {
    const past = [{ endedAt: '2099-07-07T10:00:00Z', dateLabel: '7 juil.', energyLabel: '12,3 kWh', amountLabel: '4,31 €', state: 'due' }];
    const { calls } = stubApi(baseRoutes({
      'GET /me': ME, 'GET /ev-charging': { ...IDLE, past }, 'GET /note': NOTE, 'POST /note/pay': { paymentUrl: 'https://pay.example.test/1' },
    }));
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign, origin: window.location.origin, pathname: '/recharge', href: window.location.href });
    renderApp('/recharge');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Régler maintenant · 4,31 €' }));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/note/pay')).toBe(true);
    expect(assign).toHaveBeenCalledWith('https://pay.example.test/1');
  });

  it('a paid charge says so and offers no payment', async () => {
    const past = [{ endedAt: '2099-07-07T10:00:00Z', dateLabel: '7 juil.', energyLabel: '12,3 kWh', amountLabel: '4,31 €', state: 'paid' }];
    stubApi(baseRoutes({ 'GET /me': ME, 'GET /ev-charging': { ...IDLE, past }, 'GET /note': NOTE }));
    renderApp('/recharge');
    expect(await screen.findByText(/Réglé/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Régler maintenant/ })).toBeNull();
  });

  it('rule 15: an offered charge reads « Offert » and asks nothing; a due one with no payable note (arrival SAS not done) shows « À régler » and no button', async () => {
    const line = { endedAt: '2099-07-07T10:00:00Z', dateLabel: '7 juil.', energyLabel: '12,3 kWh', amountLabel: '4,31 €' };
    stubApi(baseRoutes({ 'GET /me': ME, 'GET /ev-charging': { ...IDLE, past: [{ ...line, state: 'offered' }] }, 'GET /note': NOTE }));
    const offered = renderApp('/recharge');
    expect(await screen.findByText(/Offert/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Régler maintenant/ })).toBeNull();
    offered.unmount();
    stubApi(baseRoutes({ 'GET /me': ME, 'GET /ev-charging': { ...IDLE, past: [{ ...line, state: 'due' }] }, 'GET /note': { ...NOTE, payable: null } }));
    renderApp('/recharge');
    expect(await screen.findByText(/À régler/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Régler maintenant/ })).toBeNull();
  });

  it('rule 14: the home card under the stay card opens the page', async () => {
    stubApi(baseRoutes({ 'GET /me': { ...ME, evCharge: { label: 'Recharge en cours · 12,3 kWh · 4,31 €' } }, 'GET /ev-charging': ACTIVE, 'GET /note': NOTE }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: /Recharge en cours · 12,3 kWh · 4,31 €/ }));
    expect(await screen.findByRole('region', { name: 'Recharge' })).toBeInTheDocument();
  });
});
