// PropertyPlatformsTab — only this property's calendars are edited here; the platform's global
// settings are read-only chips linking to Plateformes (specs/settings/settings-rationalization.md rule 18).

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));
vi.mock('../../IcalExportCard', () => ({ default: () => null }));
vi.mock('../../DialogProvider', () => {
  const toast = { showSuccess: vi.fn(), showError: vi.fn() };
  return { __esModule: true, useToast: () => toast };
});
vi.mock('../../../services/calendarApi', () => ({ calendarApi: { getPlatformSettings: vi.fn(), setPlatformColor: vi.fn() } }));
vi.mock('../../../services/catalogueApi', () => ({
  catalogueApi: {
    getPropertyPlatforms: vi.fn(),
    createPropertyIcalSource: vi.fn(),
    updatePropertyIcalSource: vi.fn(),
    deletePropertyIcalSource: vi.fn(),
    syncPropertyIcalSource: vi.fn(),
    syncAllPropertyIcalSources: vi.fn(),
  },
}));

import { calendarApi } from '../../../services/calendarApi';
import { catalogueApi } from '../../../services/catalogueApi';
import PropertyPlatformsTab from '../PropertyPlatformsTab';

const ROWS = [
  { platformKey: 'direct', platformLabel: 'Direct', isDirect: true, isDirectChannel: true, isBuiltIn: true, url: '', disabled: false, sourceId: null },
  { platformKey: 'airbnb', platformLabel: 'Airbnb', color: '#FF5A5F', isDirect: false, isDirectChannel: false, isBuiltIn: true, url: '', touristTaxCollection: 'platform_reversed', platformTakesDeposit: 0, payoutDueDays: 12, disabled: false, sourceId: null },
  { platformKey: 'vrbo', platformLabel: 'Vrbo', isDirect: false, isDirectChannel: false, isBuiltIn: false, url: 'https://v/c.ics', touristTaxCollection: 'owner', payoutDueDays: 10, disabled: true, sourceId: 11, lastSyncStatus: 'success' },
];

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getPropertyPlatforms.mockResolvedValue({ platforms: ROWS.map((r) => ({ ...r })) });
  calendarApi.getPlatformSettings.mockResolvedValue({ platforms: [{ id: 3, name: 'Airbnb', commissionPercent: 16.44 }] });
  catalogueApi.createPropertyIcalSource.mockResolvedValue({});
  catalogueApi.updatePropertyIcalSource.mockResolvedValue({});
});

const renderTab = () => render(<MemoryRouter><PropertyPlatformsTab propertyId={5} propertyName="Le Moulin" canManage /></MemoryRouter>);

test('the global settings are read-only chips, with a link to Plateformes', async () => {
  renderTab();
  const airbnb = await screen.findByTestId('platform-row-airbnb');
  expect(within(airbnb).getByText('16,44 %')).toBeInTheDocument();
  expect(within(airbnb).getByText('Taxe : encaissée par la plateforme, reversée par vous')).toBeInTheDocument();
  expect(within(airbnb).getByText('Virement 12 j')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByRole('link', { name: 'Plateformes' })).toHaveAttribute('href', '/settings/plateformes');
});

test('editing the URL of an unconfigured platform creates its source; a non-http URL is refused', async () => {
  renderTab();
  const airbnb = await screen.findByTestId('platform-row-airbnb');
  fireEvent.click(within(airbnb).getByRole('button', { name: "Modifier l'URL" }));
  fireEvent.change(screen.getByLabelText('URL iCal'), { target: { value: 'ftp://nope' } });
  fireEvent.click(within(airbnb).getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText(/Un lien complet/)).toBeInTheDocument();
  expect(catalogueApi.createPropertyIcalSource).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('URL iCal'), { target: { value: 'https://airbnb.test/cal.ics' } });
  fireEvent.click(within(airbnb).getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(catalogueApi.createPropertyIcalSource).toHaveBeenCalledWith(5, expect.objectContaining({ platformKey: 'airbnb', url: 'https://airbnb.test/cal.ics' })));
});

test('a disabled calendar keeps its live buttons in colour: « Réactiver » filled, « Retirer » red, « Synchroniser » greyed', async () => {
  renderTab();
  const vrbo = await screen.findByTestId('platform-row-vrbo');
  expect(within(vrbo).getByText('Désactivé')).toBeInTheDocument();
  expect(within(vrbo).getByRole('button', { name: 'Réactiver' })).toHaveClass('MuiButton-contained');
  expect(within(vrbo).getByRole('button', { name: 'Retirer' })).toBeEnabled();
  expect(within(vrbo).getByRole('button', { name: /Synchroniser/ })).toBeDisabled();
});

test('a built-in platform cannot be removed; a custom configured one can', async () => {
  renderTab();
  await screen.findByTestId('platform-row-vrbo');
  expect(within(screen.getByTestId('platform-row-airbnb')).queryByRole('button', { name: 'Retirer' })).toBeNull();
  expect(within(screen.getByTestId('platform-row-vrbo')).getByRole('button', { name: 'Retirer' })).toBeInTheDocument();
});
