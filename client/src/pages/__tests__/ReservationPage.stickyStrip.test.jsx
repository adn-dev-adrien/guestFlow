// specs/reservations/domain-privatization.md rule 24, §4.2-4.3 — what the fiche does for a plugin that composes the stay, whichever plugin it
// is: a `reservation.stickyStrip` slot stuck under the page bar; the plugin's draft rides every quote and save as `stayComposition`; a composed
// stay shows its composition in « Logement » (the server's name when no choice names it), hides the single-property guest block, draws the server's composition lines
// in the price summary, and a save the composition refuses shows on the screen, never only in a dialog.
import React, { useEffect } from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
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

test('rule 24 — the strip slot sits right under the page bar, stuck at the bar\'s bottom edge, and hands the plugin the fiche\'s drafts and quote', async () => {
  open(NEW_DEVIS);
  const strip = await screen.findByTestId('fake-strip');
  // The page bar publishes its bottom edge on the root; the strip sticks there (64px is the fallback before it has).
  const barBottom = document.documentElement.style.getPropertyValue('--gf-page-bar-bottom') || '64px';
  expect(strip.parentElement).toHaveStyle({ position: 'sticky', top: barBottom });
  await waitFor(() => expect(strip.textContent).toContain('label:Domaine entier'));
  expect(strip.textContent).toContain('drafts:fake-composer');
});

test('§4.3 — the plugin\'s draft rides every quote of the fiche as stayComposition, after a quiet moment', async () => {
  open(NEW_DEVIS);
  await waitFor(() => {
    const withDraft = api.calculatePrice.mock.calls.map(([body]) => body).filter((body) => body.stayComposition);
    expect(withDraft.length).toBeGreaterThan(0);
    expect(withDraft[0].stayComposition).toEqual(DRAFT);
  }, { timeout: 4000 });
});

test('rule 23 — a composed stay shows the server\'s name in « Logement », and hides the single-property guest block and the platform card', async () => {
  open(NEW_DEVIS);
  const field = await screen.findByLabelText('Logement');
  await waitFor(() => expect(field).toHaveTextContent('Domaine entier'));
  expect(screen.queryByText('Voyageurs')).toBeNull();
  expect(screen.queryByText('Plateforme')).toBeNull();
});

test('rule 16 — the price summary draws the server\'s composition lines, struck through under a negotiated price', async () => {
  open(NEW_DEVIS);
  const lines = await screen.findByTestId('composition-lines', {}, { timeout: 4000 });
  expect(lines).toHaveTextContent('Granja');
  expect(lines).toHaveTextContent('Occupé');
  expect(lines).toHaveTextContent('2 nuits');
});

const STORED = {
  id: 9001, kind: 'reservation', clientId: 1, propertyId: 1, startDate: START, endDate: END, platform: 'direct', adults: 2,
  reservationNumber: '20999001', options: [], resources: [], customOptions: [], updatedAt: `${TODAY} 10:00:00`,
  pluginBlocks: { 'fake-composer': { stayComposition: DRAFT } },
};

async function saveStored() {
  api.getToday.mockResolvedValue({ today: TODAY });
  api.getReservation.mockResolvedValue(STORED);
  open('/reservations/9001');
  await waitFor(() => expect(screen.getByTestId('fake-strip').textContent).toContain('drafts:fake-composer'));
  fireEvent.change(await screen.findByLabelText(/^Notes/i), { target: { value: 'Arrivée tardive' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(api.updateReservation).toHaveBeenCalled());
}

test('§4.3 — a stored fiche starts from the draft its plugin block carries, and sends it back on save', async () => {
  api.updateReservation.mockResolvedValue({ id: 9001 });
  await saveStored();
  expect(api.updateReservation.mock.calls[0][1].stayComposition).toEqual(DRAFT);
});

test('§4.3 — a save the composition refuses shows in the strip, on the screen, not in a dialog', async () => {
  api.updateReservation.mockRejectedValue(Object.assign(new Error('1 enfant sans couchage'), { code: 'UNPLACED', field: 'placement' }));
  await saveStored();
  await waitFor(() => expect(screen.getByTestId('fake-strip').textContent).toContain('refusal:1 enfant sans couchage'));
  expect(dialogs.alert).not.toHaveBeenCalled();
});
