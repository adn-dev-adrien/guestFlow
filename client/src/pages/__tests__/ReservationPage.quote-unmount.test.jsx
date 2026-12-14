// specs/tech/server-test-isolation.md rule 26 — the fiche's debounced quote is cancelled when the page goes: a stay composed by a plugin waits a quiet moment
// before asking the server, and an answer (or a refusal) that lands after the page unmounted — after jsdom teardown in a suite — must never be asked nor applied.
import React, { useEffect } from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.setConfig({ testTimeout: 30000 });

const apiDomains = await vi.hoisted(async () => (await import('../../__tests__/apiDomainMocks')).apiDomainMocks(() => {
  const calls = {};
  const handler = {
    get(_t, name) {
      if (name === '__esModule') return false;
      if (!calls[name]) calls[name] = vi.fn(async () => ([]));
      return calls[name];
    },
  };
  return { __esModule: true, default: new Proxy({}, handler) };
}));
vi.mock('../../services/settingsApi', () => apiDomains.settings());
vi.mock('../../services/clientsApi', () => apiDomains.clients());
vi.mock('../../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../../services/pricingApi', () => apiDomains.pricing());
vi.mock('../../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../../services/paymentsApi', () => apiDomains.payments());
vi.mock('../../services/financeApi', () => apiDomains.finance());
vi.mock('../../services/emailsApi', () => apiDomains.emails());
vi.mock('../../services/devisApi', () => apiDomains.devis());
vi.mock('../../services/calendarApi', () => apiDomains.calendar());
vi.mock('../../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../../services/pluginsApi', () => apiDomains.plugins());
const dialogs = vi.hoisted(() => ({ alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() }));
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => dialogs,
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({
  usePlugin: (id) => id === 'fake-composer',
  usePlugins: () => ({ plugins: [], isActive: (id) => id === 'fake-composer' }),
}));

const DRAFT = { plugin: 'fake-composer', properties: [{ propertyId: 1, occupied: true, adults: 2, children: 0, babies: 0 }], extraBeds: [] };
vi.mock('../../plugins/index', () => {
  const Card = ({ pluginDrafts, setPluginDraft, compositionRequest }) => {
    useEffect(() => {
      if (!pluginDrafts['fake-composer'] && compositionRequest && compositionRequest.plugin === 'fake-composer') setPluginDraft('fake-composer', DRAFT);
    }, [pluginDrafts, setPluginDraft, compositionRequest]);
    return <div data-testid="fake-card">{pluginDrafts['fake-composer'] ? 'composition' : 'none'}</div>;
  };
  const Strip = ({ pluginDrafts, refusal, quote }) => (
    <div data-testid="fake-strip">
      {`drafts:${Object.keys(pluginDrafts).join(',')}|`}
      {`label:${quote?.composition?.display?.propertyLabel || ''}|`}
      {refusal ? `refusal:${refusal.message}` : ''}
    </div>
  );
  return {
    __esModule: true,
    default: [{
      id: 'fake-composer',
      contributes: {
        'reservation.compositionCard': [{ key: 'card', order: 1, Component: Card }],
        'reservation.stickyStrip': [{ key: 'strip', order: 1, Component: Strip }],
      },
    }],
  };
});

import { settingsApi as api } from '../../services/settingsApi';
import ReservationPage from '../ReservationPage';

// Dates built from today so the stay stays in the future (a past stay is locked).
const isoIn = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const TODAY = isoIn(0);
const START = isoIn(200);
const END = isoIn(202);

const QUOTE = {
  optionLines: [], resourceLines: [], totalPrice: 100, finalPrice: 100,
  composition: {
    lines: [{ key: 'p1', kind: 'property', propertyId: 1, label: 'Granja', detail: '2 nuits', amount: 100, tag: 'Occupé' }],
    touristTax: { total: 0, perProperty: [] }, info: [], placement: {},
    display: { propertyLabel: 'Domaine entier', stayName: 'le domaine', documentTitle: 'Privatisation du domaine' },
  },
};

function open(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider theme={theme}>
        <Routes>
          <Route path="/reservations/new" element={<ReservationPage />} />
          <Route path="/reservations/:reservationId" element={<ReservationPage />} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja', singleBeds: 2, doubleBeds: 2, maxGuests: 6, maxBabies: 1 }]);
  api.getProperty.mockResolvedValue({ id: 1, name: 'Granja', options: [], optionGroups: { ungrouped: [] }, resources: [] });
  api.getClients.mockResolvedValue([{ id: 1, firstName: 'Jean', lastName: 'Dupont', email: 'jean@example.test' }]);
  api.getReservations.mockResolvedValue([]);
  api.getOccupiedDates.mockResolvedValue([]);
  api.getResourcesAvailability.mockResolvedValue([]);
  api.getBabyBedAvailability.mockResolvedValue({ totalQuantity: 3, reserved: 0, available: 3 });
  api.calculatePrice.mockResolvedValue(QUOTE);
});

const NEW_DEVIS = `/reservations/new?mode=devis&composition=fake-composer&startDate=${START}&endDate=${END}`;

test('rule 26 — a composed fiche left before its quiet moment never asks the server for the quote', async () => {
  const view = open(NEW_DEVIS);
  await screen.findByTestId('fake-strip');
  const before = api.calculatePrice.mock.calls.length;
  view.unmount();
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  expect(api.calculatePrice.mock.calls.length).toBe(before);
});
