// specs/linen/bathrobe-stay-option.md rules 6-7 — an article with a `count` (bath linen, bathrobe) opens on the server's default,
// bounded by its minimum and maximum, and the order's quantity is that count.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SHOP, baseRoutes, item, renderApp, stubApi } from './guestFixtures';

const robe = item({
  id: 21, title: 'Peignoir', priceLabel: '5,00 €', priceUnitLabel: 'le peignoir', maxQuantity: 1, count: { kind: 'bathrobes', default: 3, min: 1, max: 4 },
});
const shop = { ...SHOP, categories: [{ name: 'Linge', items: [robe, item({ id: 22, title: 'Cidre' })] }] };
const quoteOf = (quantity) => ({ lines: [{ kind: 'option', id: 21, title: 'Peignoir', quantity, total: 5 * quantity, totalLabel: `${5 * quantity},00 €` }], total: 5 * quantity, totalLabel: `${5 * quantity},00 €`, needsDelivery: false });

describe('shop — counted articles', () => {
  it('« + » adds the default count, not 1', async () => {
    const { calls } = stubApi(baseRoutes({ 'GET /shop': shop, 'POST /orders/quote': quoteOf(3) }));
    renderApp('/boutique');
    await userEvent.click(await screen.findByRole('button', { name: 'Ajouter Peignoir' }));
    await waitFor(() => expect(document.querySelector('.cartbar .n')).toHaveTextContent('3'));
    await waitFor(() => expect(calls.some((c) => c.path === '/orders/quote')).toBe(true));
    expect(calls.filter((c) => c.path === '/orders/quote').at(-1).body.lines).toEqual([{ kind: 'option', id: 21, quantity: 3 }]);
  });

  it('the sheet opens on the default, − / + stop at the server bounds, and the line is replaced, not added to', async () => {
    stubApi(baseRoutes({ 'GET /shop': shop, 'POST /orders/quote': quoteOf(4) }));
    renderApp('/boutique');
    await userEvent.click(await screen.findByRole('button', { name: /^Peignoir, 5,00/ }));
    const group = await screen.findByRole('group', { name: 'Peignoir' });
    expect(group).toHaveTextContent('3');
    expect(screen.getByText('Nombre de peignoirs')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Plus' }));
    expect(group).toHaveTextContent('4');
    expect(screen.getByRole('button', { name: 'Plus' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /^Ajouter/ }));
    await waitFor(() => expect(document.querySelector('.cartbar .n')).toHaveTextContent('4'));
    await userEvent.click(await screen.findByRole('button', { name: /^Peignoir, 5,00/ }));
    const again = await screen.findByRole('group', { name: 'Peignoir' });
    expect(again).toHaveTextContent('4');
    await userEvent.click(screen.getByRole('button', { name: /^Ajouter/ }));
    await waitFor(() => expect(document.querySelector('.cartbar .n')).toHaveTextContent('4'));
  });

  it('an ordinary article is untouched: « + » adds 1', async () => {
    stubApi(baseRoutes({ 'GET /shop': shop, 'POST /orders/quote': { lines: [], total: 4.5, totalLabel: '4,50 €', needsDelivery: false } }));
    renderApp('/boutique');
    await userEvent.click(await screen.findByRole('button', { name: 'Ajouter Cidre' }));
    await waitFor(() => expect(document.querySelector('.cartbar .n')).toHaveTextContent('1'));
  });
});
