// GroupedListingsCard — specs/platforms/grouped-platform-listings.md rules 3, 5, 6: the card in Paramètres › Plateformes.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';

const toast = vi.hoisted(() => ({ showSuccess: vi.fn(), showError: vi.fn() }));
vi.mock('../DialogProvider', () => ({ __esModule: true, useToast: () => toast }));
vi.mock('../../services/calendarApi', () => ({
  calendarApi: {
    getIcalListings: vi.fn(), getPlatformSettings: vi.fn(), createIcalListing: vi.fn(), updateIcalListing: vi.fn(),
    deleteIcalListing: vi.fn(), regenerateIcalListingToken: vi.fn(), saveIcalListingSource: vi.fn(),
    deleteIcalListingSource: vi.fn(), syncIcalListingSource: vi.fn(), getListingPriceGrid: vi.fn(), markListingPricesReported: vi.fn(),
  },
}));
vi.mock('../../services/catalogueApi', () => ({ catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import GroupedListingsCard from '../GroupedListingsCard';

const LISTING = {
  id: 7, name: 'Granja & dépendances', leadPropertyId: 1,
  properties: [{ id: 1, name: 'La Granja', maxGuests: 12, maxBabies: 2 }, { id: 2, name: 'L’annexe', maxGuests: 4, maxBabies: 1 }],
  capacity: { guests: 16, babies: 3 }, upcomingStays: 0, exportUrl: 'https://gf.test/api/ical/export/abc',
  sources: [{ platformKey: 'airbnb', platformLabel: 'Airbnb', isDirect: false, url: 'https://a/c.ics', disabled: false, sourceId: 3, syncStatus: { tone: 'success', text: 'Synchronisé', detail: '' } }],
  addablePlatforms: [{ platformKey: 'booking', platformLabel: 'Booking' }],
};
const PROPS = [{ id: 1, name: 'La Granja', maxGuests: 12 }, { id: 2, name: 'L’annexe', maxGuests: 4 }, { id: 3, name: 'Le billard', maxGuests: 2 }];

beforeEach(() => {
  vi.clearAllMocks();
  calendarApi.getIcalListings.mockResolvedValue([LISTING]);
  calendarApi.getListingPriceGrid.mockResolvedValue({ computable: false, reason: 'Grille non calculée : L’annexe a plusieurs saisons.' });
  catalogueApi.getProperties.mockResolvedValue(PROPS);
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue() } });
});

test('draws each listing with its chips, the server capacity and its calendar line', async () => {
  render(<GroupedListingsCard />);
  const block = await screen.findByTestId('listing-7');
  expect(within(block).getByText('16 personnes')).toBeInTheDocument();
  expect(within(block).getByText('La Granja · principal')).toBeInTheDocument();
  expect(within(block).getByText('L’annexe')).toBeInTheDocument();
  expect(within(block).getByTestId('platform-row-airbnb')).toBeInTheDocument();
});

test('says so when there is no listing, and when a listing keeps fewer than two properties', async () => {
  calendarApi.getIcalListings.mockResolvedValue([]);
  const { unmount } = render(<GroupedListingsCard />);
  expect(await screen.findByText('Aucune annonce groupée.')).toBeInTheDocument();
  unmount();
  calendarApi.getIcalListings.mockResolvedValue([{ ...LISTING, properties: [LISTING.properties[0]] }]);
  render(<GroupedListingsCard />);
  expect(await screen.findByText('Moins de deux logements : cette annonce ne bloque plus rien.')).toBeInTheDocument();
});

test('copies the export link', async () => {
  render(<GroupedListingsCard />);
  fireEvent.click(await screen.findByRole('button', { name: 'Copier le lien' }));
  await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(LISTING.exportUrl));
});

test('a server refusal on create is drawn on its field and nothing closes', async () => {
  calendarApi.getIcalListings.mockResolvedValue([]);
  calendarApi.createIcalListing.mockRejectedValue(Object.assign(new Error('LISTING_NAME_TAKEN'), { error: 'LISTING_NAME_TAKEN' }));
  render(<GroupedListingsCard />);
  fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle annonce groupée' }));
  fireEvent.change(await screen.findByLabelText('Nom'), { target: { value: 'Granja' } });
  fireEvent.click(await screen.findByRole('checkbox', { name: /La Granja/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /L’annexe/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('Une annonce porte déjà ce nom.')).toBeInTheDocument();
  expect(calendarApi.createIcalListing).toHaveBeenCalledWith({ name: 'Granja', leadPropertyId: 1, propertyIds: [1, 2] });
});

test('a 409 on delete shows the server message in the dialog', async () => {
  const message = 'Des séjours à venir viennent de cette annonce : ses logements ne peuvent plus changer.';
  calendarApi.deleteIcalListing.mockRejectedValue(Object.assign(new Error(message), { status: 409, error: 'LISTING_HAS_UPCOMING_STAYS' }));
  render(<GroupedListingsCard />);
  fireEvent.click(await screen.findByRole('button', { name: 'Supprimer' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
});
