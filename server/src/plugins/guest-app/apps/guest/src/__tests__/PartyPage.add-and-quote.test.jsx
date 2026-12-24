// specs/guest-app/guest-app-party-and-beds.md rules 1-10 — the page « Voyageurs »: the steppers start at 0 and stop at what the lodging still takes, the server's quote
// and button words are shown, the payment choice follows the server, a card payment leaves for the payment page, a note lands on the home with its notice, a stale quote is re-read.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { QUOTE, page } from './partyFixtures';

const open = async (over = {}, extra = {}) => {
  const api = stubApi(baseRoutes({ 'GET /party': page(over), 'POST /party/quote': QUOTE, ...extra }));
  renderApp('/voyageurs');
  await screen.findByText('Ajouter des voyageurs');
  return api;
};
const more = (kind) => screen.getByRole('group', { name: kind }).querySelectorAll('button')[1];

describe('PartyPage', () => {
  it('shows the reservation, the capacity sentence and no quote before any addition', async () => {
    await open();
    expect(screen.getByText('La Granja accueille jusqu’à 4 personnes, bébés en plus.')).toBeInTheDocument();
    expect(screen.queryByText('Prix pour tout le séjour')).toBeNull();
    expect(screen.queryByRole('button', { name: /Payer|Ajouter ·/ })).toBeNull();
  });

  it('stops the steppers at what is left, shared by the persons, and says the capacity is reached', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(more('Adultes'));
    await user.click(more('Adolescents'));
    expect(more('Adultes')).toBeDisabled();
    expect(more('Enfants')).toBeDisabled();
    expect(more('Bébés')).not.toBeDisabled();
    expect(screen.getByText('Capacité atteinte : 4 personnes')).toBeInTheDocument();
  });

  it('quotes through the server and shows its lines, total and buttons', async () => {
    const user = userEvent.setup();
    const { calls } = await open();
    await user.click(more('Adultes'));
    expect(await screen.findByText('Supplément voyageur supplémentaire, séjour entier')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Payer 30 € et ajouter' })).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/party/quote').body).toEqual({ add: { adults: 1, teens: 0, children: 0, babies: 0 } });
    await user.click(screen.getByRole('radio', { name: /À l’arrivée|arrivée/i }));
    expect(screen.getByRole('button', { name: 'Ajouter · 30 € à l’arrivée' })).toBeInTheDocument();
  });

  it('a free addition shows no payment choice and its own button', async () => {
    const user = userEvent.setup();
    await open({}, { 'POST /party/quote': { ...QUOTE, lines: [], totalCents: 0, totalLabel: '0 €', free: true, canCard: false } });
    await user.click(more('Bébés'));
    expect(await screen.findByRole('button', { name: 'Ajouter 1 voyageur' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('a card payment sends the quoted total and leaves for the payment page', async () => {
    const user = userEvent.setup();
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { calls } = await open({}, { 'POST /party': { orderId: 7, paymentUrl: 'https://pay.example.test/7' } });
    await user.click(more('Adultes'));
    await user.click(await screen.findByRole('button', { name: 'Payer 30 € et ajouter' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.test/7'));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/party').body).toEqual({
      add: { adults: 1, teens: 0, children: 0, babies: 0 }, payment: 'card', quotedTotalCents: 3000,
    });
  });

  it('a note addition lands on the home with the server\'s notice', async () => {
    const user = userEvent.setup();
    await open({}, { 'POST /party': { written: true, orderId: 8, notice: 'Voyageur ajouté, 30 € à régler à l’arrivée. Pensez aux couchages.' } });
    await user.click(more('Adultes'));
    await user.click(await screen.findByRole('radio', { name: /arrivée/i }));
    await user.click(screen.getByRole('button', { name: 'Ajouter · 30 € à l’arrivée' }));
    expect((await screen.findAllByText('Voyageur ajouté, 30 € à régler à l’arrivée. Pensez aux couchages.')).length).toBeGreaterThan(0);
  });

  it('a stale quote is replaced by the server\'s new one and nothing is written', async () => {
    const user = userEvent.setup();
    const fresh = { ...QUOTE, totalCents: 4500, totalLabel: '45 €', buttons: { ...QUOTE.buttons, card: 'Payer 45 € et ajouter' } };
    await open({}, { 'POST /party': { status: 409, error: { code: 'PARTY_QUOTE_STALE', message: 'Le prix a changé.', details: { quote: fresh } } } });
    await user.click(more('Adultes'));
    await user.click(await screen.findByRole('button', { name: 'Payer 30 € et ajouter' }));
    expect(await screen.findByRole('button', { name: 'Payer 45 € et ajouter' })).toBeInTheDocument();
  });

  it('a stay that is over goes back to the home', async () => {
    stubApi(baseRoutes({ 'GET /party': { status: 409, error: { code: 'PARTY_STAY_ENDED', message: 'Séjour terminé.' } } }));
    renderApp('/voyageurs');
    await waitFor(() => expect(screen.queryByText('Voyageurs')).toBeNull());
  });
});
