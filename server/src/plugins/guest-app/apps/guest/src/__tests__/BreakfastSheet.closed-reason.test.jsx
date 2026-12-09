// specs/guest-app/guest-app.md rule 118 (loop December 2, guest-app-stay-b2) — a closed shop says the server's reason everywhere: the breakfast sheet, the bath card
// of the shop; « Dès votre arrivée » / « Disponible pendant votre séjour. » never contradict « La boutique est fermée. Bon retour chez vous ! ».
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BreakfastSheet from '../components/BreakfastSheet';
import { LangContext } from '../i18n';
import {
  SHOP, baseRoutes, item, renderApp, stubApi,
} from './guestFixtures';

const BREAKFAST = {
  kind: 'breakfast', id: 3, title: 'Petit-déjeuner', priceLabel: '12 €', priceUnitLabel: 'par personne', needsStaff: true, maxQuantity: 4, mornings: [],
};
const CLOSED = 'La boutique est fermée. Bon retour chez vous !';
const show = (props) => render(<LangContext.Provider value="fr"><BreakfastSheet item={BREAKFAST} partySize={2} open onClose={vi.fn()} onAdd={vi.fn()} {...props} /></LangContext.Provider>);

describe('closed shop — the server sentence (rule 118)', () => {
  it('the breakfast sheet prints the shop’s closed reason', () => {
    show({ readOnly: true, closedReason: CLOSED });
    expect(screen.getByText(CLOSED)).toBeInTheDocument();
    expect(screen.queryByText('Disponible pendant votre séjour.')).toBeNull();
  });

  it('with no reason the stay sentence stays', () => {
    show({ readOnly: true });
    expect(screen.getByText('Disponible pendant votre séjour.')).toBeInTheDocument();
  });

  it('the shop’s bath card does not say « Dès votre arrivée » under the closed banner', async () => {
    const bath = item({
      id: 9, kind: 'resource', title: 'Bain nordique', scheduling: 'hourly',
    });
    stubApi(baseRoutes({ 'GET /shop': { ...SHOP, open: false, closedReason: CLOSED, categories: [{ name: 'Bien-être', items: [bath] }] } }));
    renderApp('/boutique');
    expect(await screen.findByText(CLOSED)).toBeInTheDocument();
    expect(screen.queryByText('Dès votre arrivée')).toBeNull();
  });
});
