// PropertyPlatformsTab — the read-only line of the grouped listings a property belongs to
// (specs/platforms/grouped-platform-listings.md rule 3).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));
vi.mock('../../IcalExportCard', () => ({ default: () => null }));
vi.mock('../../DialogProvider', () => ({ __esModule: true, useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }));
vi.mock('../../../services/calendarApi', () => ({ calendarApi: { getPlatformSettings: vi.fn(), getPropertyIcalListings: vi.fn() } }));
vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getPropertyPlatforms: vi.fn() } }));

import { calendarApi } from '../../../services/calendarApi';
import { catalogueApi } from '../../../services/catalogueApi';
import PropertyPlatformsTab from '../PropertyPlatformsTab';

const renderTab = () => render(<MemoryRouter><PropertyPlatformsTab propertyId={2} propertyName="L’annexe" canManage /></MemoryRouter>);

beforeEach(() => {
  catalogueApi.getPropertyPlatforms.mockResolvedValue({ platforms: [] });
  calendarApi.getPlatformSettings.mockResolvedValue({ platforms: [] });
});

test('names the listing and links to Paramètres › Plateformes', async () => {
  calendarApi.getPropertyIcalListings.mockResolvedValue([{ id: 7, name: 'Granja & dépendances' }]);
  renderTab();
  const line = await screen.findByTestId('listing-membership-7');
  expect(line).toHaveTextContent('Fait partie de l\'annonce groupée « Granja & dépendances »');
  expect(screen.getByRole('link', { name: 'Paramètres › Plateformes' })).toHaveAttribute('href', '/settings/plateformes');
});

test('shows nothing when the property belongs to no listing', async () => {
  calendarApi.getPropertyIcalListings.mockResolvedValue([]);
  renderTab();
  await screen.findByText('Calendriers importés');
  expect(screen.queryByTestId('listing-membership-7')).toBeNull();
});
