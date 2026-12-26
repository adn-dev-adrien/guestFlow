// specs/guest-app/guest-app-local-amenities.md rule 28 — a place whose server state carries no label (a category with no hours) prints no state line, in the list and in the sheet.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { BINS, PLACES, placesRoutes } from './placesFixtures';

vi.mock('../components/PlacesMap', () => ({ default: () => <div data-testid="map" /> }));

describe('places — no « Horaires non renseignés » where hours mean nothing', () => {
  it('a waste point without a label shows no state, in the row or the sheet', async () => {
    const bins = { ...BINS, open: { state: 'unknown', label: null, until: null } };
    stubApi(placesRoutes({ 'GET /places': { ...PLACES, categories: [PLACES.categories[0]], places: [bins] } }));
    renderApp('/pratique');
    await screen.findByTestId('map');
    fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
    expect(document.querySelector('.pl-row-state')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Point de collecte du bourg/ }));
    expect(await screen.findByRole('heading', { name: 'Point de collecte du bourg' })).toBeInTheDocument();
    expect(document.querySelector('.pl-state')).toBeNull();
    expect(screen.queryByText('Horaires non renseignés')).toBeNull();
  });
});
