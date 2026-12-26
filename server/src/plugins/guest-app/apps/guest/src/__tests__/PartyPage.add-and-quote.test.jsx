// specs/guest-app/guest-app-party-and-beds.md rules 1-10 — the page « Voyageurs »: the steppers start at 0 and stop at what the lodging still takes, the server's quote
// and button words are shown, above 0 € the addition is online and non-refundable (notice, mandatory box, no « À l’arrivée »), a card payment leaves for the payment page, a free addition lands on the home with its notice, a stale quote is re-read.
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

  it('quotes through the server and shows its lines, total, the non-refundable notice and the card button — no « À l’arrivée »', async () => {
    const user = userEvent.setup();
    const { calls } = await open();
    await user.click(more('Adultes'));
    expect(await screen.findByText('Supplément voyageur supplémentaire, séjour entier')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Payer 30 € en ligne et ajouter' })).toBeInTheDocument();
    expect(screen.getByText(/^Non remboursable, comme votre séjour/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/party/quote').body).toEqual({ add: { adults: 1, teens: 0, children: 0, babies: 0 } });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText(/arrivée/)).toBeNull();
  });

  it('the button waits for the box « J’ai compris, ce supplément n’est pas remboursable. », and a new draft unticks it', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(more('Adultes'));
    const pay = await screen.findByRole('button', { name: 'Payer 30 € en ligne et ajouter' });
    expect(pay).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'J’ai compris, ce supplément n’est pas remboursable.' }));
    expect(pay).toBeEnabled();
    await user.click(more('Bébés'));
    expect(await screen.findByRole('checkbox', { name: 'J’ai compris, ce supplément n’est pas remboursable.' })).not.toBeChecked();
  });

  it('a free addition shows no notice, no box and its own button', async () => {
    const user = userEvent.setup();
    await open({}, { 'POST /party/quote': { ...QUOTE, lines: [], totalCents: 0, totalLabel: '0 €', free: true, canCard: false, nonRefundable: null } });
    await user.click(more('Bébés'));
    expect(await screen.findByRole('button', { name: 'Ajouter 1 voyageur' })).toBeEnabled();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/Non remboursable/)).toBeNull();
  });

  it('a card payment sends the quoted total with the acceptance and leaves for the payment page', async () => {
    const user = userEvent.setup();
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { calls } = await open({}, { 'POST /party': { orderId: 7, paymentUrl: 'https://pay.example.test/7' } });
    await user.click(more('Adultes'));
    await user.click(await screen.findByRole('checkbox', { name: /J’ai compris/ }));
    await user.click(screen.getByRole('button', { name: 'Payer 30 € en ligne et ajouter' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.test/7'));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/party').body).toEqual({
      add: { adults: 1, teens: 0, children: 0, babies: 0 }, quotedTotalCents: 3000, nonRefundableAccepted: true,
    });
  });

  it('a free addition lands on the home with the server\'s notice', async () => {
    const user = userEvent.setup();
    await open({}, {
      'POST /party/quote': { ...QUOTE, lines: [], totalCents: 0, totalLabel: '0 €', free: true, nonRefundable: null },
      'POST /party': { written: true, orderId: 8, notice: 'Voyageur ajouté, sans supplément. Pensez aux couchages.' },
    });
    await user.click(more('Bébés'));
    await user.click(await screen.findByRole('button', { name: 'Ajouter 1 voyageur' }));
    expect((await screen.findAllByText('Voyageur ajouté, sans supplément. Pensez aux couchages.')).length).toBeGreaterThan(0);
  });

  it('without a payment provider an addition above 0 € says so and cannot be sent', async () => {
    const user = userEvent.setup();
    await open({}, { 'POST /party/quote': { ...QUOTE, canCard: false } });
    await user.click(more('Adultes'));
    expect(await screen.findByText(/paiement en ligne est momentanément indisponible/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Payer 30 € en ligne et ajouter' })).toBeDisabled();
  });

  it('a stale quote is replaced by the server\'s new one and nothing is written', async () => {
    const user = userEvent.setup();
    const fresh = { ...QUOTE, totalCents: 4500, totalLabel: '45 €', buttons: { ...QUOTE.buttons, card: 'Payer 45 € en ligne et ajouter' } };
    await open({}, { 'POST /party': { status: 409, error: { code: 'PARTY_QUOTE_STALE', message: 'Le prix a changé.', details: { quote: fresh } } } });
    await user.click(more('Adultes'));
    await user.click(await screen.findByRole('checkbox', { name: /J’ai compris/ }));
    await user.click(screen.getByRole('button', { name: 'Payer 30 € en ligne et ajouter' }));
    expect(await screen.findByRole('button', { name: 'Payer 45 € en ligne et ajouter' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /J’ai compris/ })).not.toBeChecked();
  });

  it('a stay that is over goes back to the home', async () => {
    stubApi(baseRoutes({ 'GET /party': { status: 409, error: { code: 'PARTY_STAY_ENDED', message: 'Séjour terminé.' } } }));
    renderApp('/voyageurs');
    await waitFor(() => expect(screen.queryByText('Voyageurs')).toBeNull());
  });
});
