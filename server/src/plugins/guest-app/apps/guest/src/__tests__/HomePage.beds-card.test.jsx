// specs/guest-app/guest-app-party-and-beds.md rule 15 — the home shows the « Couchages » card the server sends in `/me` and opens the page; no field, no card.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';
import { page } from './bedPlanFixtures';

const CARD = { state: 'todo', text: 'Qui dort où ? Placez vos 5 voyageurs, les lits seront faits pour vous.', hint: 'Avant le 24 décembre.', cta: 'Répartir les couchages' };

describe('HomePage — the « Couchages » card', () => {
  it('shows the server\'s card and its button opens the page', async () => {
    stubApi(baseRoutes({ 'GET /me': { ...ME_STAY, bedsCard: CARD }, 'GET /beds': page() }));
    renderApp('/');
    expect(await screen.findByText(CARD.text)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Répartir les couchages' }));
    expect(await screen.findByRole('button', { name: /Lit double, Chambre Marron/ })).toBeInTheDocument();
  });

  it('draws no card when the lodging has no plan or the stay no bed linen', async () => {
    stubApi(baseRoutes());
    renderApp('/');
    await screen.findByText('Jour 2 sur 4');
    expect(screen.queryByText('Couchages')).toBeNull();
  });
});
