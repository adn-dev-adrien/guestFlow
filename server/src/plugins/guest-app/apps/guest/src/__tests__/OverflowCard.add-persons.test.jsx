// specs/guest-app/guest-app-party-and-beds.md rules 33-35 — « Option : l'Annexe » on the « Voyageurs » page: shown once a traveller is being added, the server's sentence, a switch and a
// stepper of persons, the steppers' ceiling grown by the overflow lodging, the switch locked when the main lodging is exceeded, « not free » without a switch, one quote and one order.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { QUOTE, page } from './partyFixtures';

const OVERFLOW = {
  offered: true, free: true, name: 'Annexe Granja', mainName: 'La Granja', maxGuests: 2, description: 'Chambre indépendante avec salle de bain privative',
  sentence: 'Chambre indépendante avec salle de bain privative : 1 lit double, jusqu’à 2 personnes',
};
const COMBINED = { ...QUOTE, totalCents: 33900, totalLabel: '339 €', buttons: { ...QUOTE.buttons, card: 'Payer 339 € et ajouter' } };

const open = async (overflow = OVERFLOW, extra = {}) => {
  const api = stubApi(baseRoutes({ 'GET /party': page({ overflow }), 'POST /party/quote': COMBINED, ...extra }));
  renderApp('/voyageurs');
  await screen.findByText('Ajouter des voyageurs');
  return api;
};
const more = (kind) => screen.getByRole('group', { name: kind }).querySelectorAll('button')[1];

describe('OverflowCard', () => {
  it('appears once a traveller is being added, with the server\'s sentence and the switch off', async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.queryByText('Option : Annexe Granja')).toBeNull();
    await user.click(more('Adultes'));
    expect(await screen.findByText('Option : Annexe Granja')).toBeInTheDocument();
    expect(screen.getByText(OVERFLOW.sentence)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Loger des voyageurs ajoutés à Annexe Granja/ })).not.toBeChecked();
  });

  it('the overflow lodging grows the steppers\' ceiling and the quote is asked with the persons', async () => {
    const user = userEvent.setup();
    const { calls } = await open();
    await user.click(more('Adultes'));
    await user.click(more('Adultes'));
    expect(more('Adultes')).not.toBeDisabled();
    await user.click(more('Adultes'));
    await user.click(screen.getByRole('switch'));
    await waitFor(() => expect(calls.filter((c) => c.path === '/party/quote').pop().body).toEqual({ add: { adults: 3, teens: 0, children: 0, babies: 0 }, overflowPersons: 1 }));
    expect(await screen.findByRole('button', { name: 'Payer 339 € et ajouter' })).toBeInTheDocument();
  });

  it('beyond the main lodging the switch is on and locked, with its sentence', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(more('Adultes'));
    await user.click(more('Adultes'));
    await user.click(more('Adultes'));
    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.getByText('Au-delà de 4 à La Granja, Annexe Granja est nécessaire.')).toBeInTheDocument();
  });

  it('a lodging not free offers no switch and says so; none named, no card', async () => {
    const user = userEvent.setup();
    await open({ ...OVERFLOW, free: false, sentence: 'Annexe Granja n’est pas libre à vos dates.' });
    await user.click(more('Adultes'));
    expect(await screen.findByText('Annexe Granja n’est pas libre à vos dates.')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('the card payment carries the overflow persons and nothing else changes', async () => {
    const user = userEvent.setup();
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { calls } = await open(OVERFLOW, { 'POST /party': { orderId: 9, paymentUrl: 'https://pay.example.test/9' } });
    await user.click(more('Adultes'));
    await user.click(await screen.findByRole('switch'));
    await user.click(await screen.findByRole('checkbox', { name: 'J’ai compris, ce supplément n’est pas remboursable.' }));
    await user.click(await screen.findByRole('button', { name: 'Payer 339 € et ajouter' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.test/9'));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/party').body).toEqual({
      add: { adults: 1, teens: 0, children: 0, babies: 0 }, overflowPersons: 1, quotedTotalCents: 33900, nonRefundableAccepted: true,
    });
  });
  it('the non-refundable acceptance is asked again once the overflow lodging changes the total', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(more('Adultes'));
    const box = await screen.findByRole('checkbox', { name: 'J’ai compris, ce supplément n’est pas remboursable.' });
    await user.click(box);
    expect(box).toBeChecked();
    await user.click(await screen.findByRole('switch'));
    expect(await screen.findByRole('checkbox', { name: 'J’ai compris, ce supplément n’est pas remboursable.' })).not.toBeChecked();
  });
});
