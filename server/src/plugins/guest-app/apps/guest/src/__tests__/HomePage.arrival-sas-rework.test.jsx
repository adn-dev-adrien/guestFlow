// specs/sas/arrival-sas-rework.md rules 8, 12-16 — the home's notices (caution, complement and its sheet) and the header's share icon (system sheet
// where the device has one, a sheet with « Copier le lien » elsewhere).
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const COMPLEMENT = {
  kind: 'complement',
  text: 'Il vous reste un complément à régler de 123 €',
  amount: 123,
  detail: { lines: [{ label: 'Linge de bain', quantity: 2, amount: 20, amountLabel: '20 €' }, { label: 'Peignoir', quantity: 1, amount: 103, amountLabel: '103 €' }], total: 123, totalLabel: '123 €' },
};
const CAUTION = { kind: 'caution', text: 'Pensez à nous remettre votre caution' };
const SHARE_URL = 'https://sejour.example.test/s/AAAA';
const meWith = (over = {}) => ({ ...ME_STAY, ...over, stay: { ...ME_STAY.stay, ...(over.stay || {}) } });

afterEach(() => {
  vi.unstubAllGlobals();
  delete navigator.share;
});

describe('the home — the notices', () => {
  it('rules 12-13: the caution then the complement, one line each; the caution has no detail', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith({ notices: [CAUTION, COMPLEMENT] }) }));
    renderApp('/');
    expect(await screen.findByText('Pensez à nous remettre votre caution')).toBeInTheDocument();
    expect(screen.getByText('Il vous reste un complément à régler de 123 €')).toBeInTheDocument();
    expect(screen.getByText('Pensez à nous remettre votre caution').closest('button')).toBeNull();
    expect(screen.getByText('Il vous reste un complément à régler de 123 €').closest('button')).not.toBeNull();
  });

  it('rule 8: the complement opens its detail — one line per item, the total and « Payer par carte »', async () => {
    const { calls } = stubApi(baseRoutes({ 'GET /me': meWith({ notices: [COMPLEMENT] }), 'POST /note/pay': { paymentUrl: 'https://pay.example.test/1' } }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: /complément à régler de 123/ }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('2 × Linge de bain')).toBeInTheDocument();
    expect(within(sheet).getByText('103 €')).toBeInTheDocument();
    expect(within(sheet).getAllByText('123 €').length).toBeGreaterThan(0);
    expect(within(sheet).getByRole('button', { name: 'Payer par carte' })).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/note/pay')).toBe(false);
  });

  it('no notice, no list', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith() }));
    renderApp('/');
    await screen.findByRole('heading', { name: /Bonjour Marie/ });
    expect(document.querySelector('.notices')).toBeNull();
  });
});

describe('the header — the share icon', () => {
  it('rule 15: on a device with the system sheet, a tap passes the stay link and the short text', async () => {
    const share = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    stubApi(baseRoutes({ 'GET /me': meWith({ stay: { shareUrl: SHARE_URL } }) }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Partager l’application' }));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: SHARE_URL, text: expect.stringContaining('Domaine Solio') }));
  });

  it('rule 15: without the system sheet, a sheet shows the link, « Copier le lien » and the line about the group', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith({ stay: { shareUrl: SHARE_URL } }) }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Partager l’application' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText(SHARE_URL)).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Copier le lien' })).toBeInTheDocument();
    expect(within(sheet).getByText('À transmettre par mail au reste du groupe.')).toBeInTheDocument();
  });

  it('no stay link, no icon', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith() }));
    renderApp('/');
    await screen.findByRole('heading', { name: /Bonjour Marie/ });
    expect(screen.queryByRole('button', { name: 'Partager l’application' })).toBeNull();
  });
});

describe('the home — what is left to pay at the departure (rules 42-45)', () => {
  const DEFERRED = {
    kind: 'complement',
    text: 'Il vous reste 60,40 € à régler avant votre départ',
    amount: 60.4,
    detail: {
      lines: [{
        label: 'Voyageur supplémentaire', detail: '1 × 25 € × 2 nuits', quantity: 1, amount: 50, amountLabel: '50 €',
      }],
      total: 60.4,
      totalLabel: '60,40 €',
      payLabel: '84,40 €',
    },
  };

  it('rules 43-44: the sheet writes the arithmetic without a repeated quantity, and the button states what it will charge', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith({ notices: [DEFERRED] }) }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: /60,40 € à régler avant votre départ/ }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('Voyageur supplémentaire')).toBeInTheDocument();
    expect(within(sheet).getByText('1 × 25 € × 2 nuits')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Régler ma note · 84,40 €' })).toBeInTheDocument();
  });

  it('rules 42, 44: the server titles the sheet, and a lodging without « Ma note » offers no payment', async () => {
    const notice = { ...DEFERRED, detail: { ...DEFERRED.detail, title: 'À régler avant votre départ', atDesk: true } };
    stubApi(baseRoutes({ 'GET /me': meWith({ notices: [notice] }) }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: /60,40 € à régler avant votre départ/ }));
    const sheet = await screen.findByRole('dialog', { name: 'À régler avant votre départ' });
    expect(within(sheet).queryByRole('button', { name: /Régler|Payer/ })).not.toBeInTheDocument();
  });

  it('rule 45: the purchases are one quiet line under the tiles that opens « Ma note »', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith({ noteBalance: { amount: 24, text: 'Votre note : 24 €' } }), 'GET /note': { due: { lines: [], total: 0, totalLabel: '0 €' }, paid: { lines: [], total: 0, totalLabel: '0 €' }, payable: null }, 'GET /orders': { orders: [] } }));
    renderApp('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Votre note : 24 €' }));
    expect(await screen.findByRole('heading', { name: 'Ma note' })).toBeInTheDocument();
  });

  it('rule 45: no balance, no line', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith() }));
    renderApp('/');
    await screen.findByRole('heading', { name: /Bonjour Marie/ });
    expect(document.querySelector('.noteline')).toBeNull();
  });
});
