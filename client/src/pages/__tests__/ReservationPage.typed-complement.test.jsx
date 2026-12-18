// specs/payments/refund-and-complement-math-on-the-server.md rules 11-13 — a complement total typed on the fiche goes to the quote as
// `complementTypedAmount`; the answer's `complementAmountOverrideDerived` becomes the stored arrival adjustment once, the typed amount is
// cleared, and the save waits for that answer.
import { vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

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
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({ alert: vi.fn(async () => {}), confirm: vi.fn(async () => false), prompt: vi.fn() }),
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import { settingsApi as api } from '../../services/settingsApi';
import { STAY, arrivalField, openPage, seedFiche } from './reservationPageHarness';

const LEDGER = {
  rows: [{ key: 'complement', label: 'Complément d\'arrivée', amount: 93.6, state: 'due', tone: 'due', stateLabel: 'À percevoir', action: null,
    detail: { slot: 'complement' }, amountEdit: { editable: true, mode: 'complement', min: null, max: null, reason: null } }],
  closing: { label: 'Reste à percevoir', amount: 93.6 }, remaining: 93.6,
};
const FICHE = { ...STAY, ledger: LEDGER, complementAdjustment: { floor: 9.6, tax: 9.6, accommodation: 0, allocation: null } };
const quoteOf = (body) => ({
  optionLines: [], resourceLines: [], finalPrice: 300, ledger: LEDGER, complementAmount: 93.6, complementAmountAuto: 93.6,
  ...(body.complementTypedAmount != null ? { complementAmountOverrideDerived: body.complementTypedAmount } : {}),
});

beforeEach(() => {
  vi.clearAllMocks();
  seedFiche(api, FICHE);
  api.calculatePrice.mockImplementation(async (body) => quoteOf(body));
  api.updateReservation.mockResolvedValue({ id: STAY.id });
});

async function typeTotal(value) {
  fireEvent.click(await screen.findByRole('button', { name: 'Détail' }));
  const field = await screen.findByLabelText(/Montant ajusté/i);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

test('rules 11-12 — the typed total is quoted, then stored as the derived adjustment and cleared', async () => {
  openPage();
  await arrivalField(FICHE.startDate);
  await typeTotal('85');
  await waitFor(() => expect(api.calculatePrice.mock.calls.some(([b]) => b.complementTypedAmount === 85)).toBe(true));
  await waitFor(() => expect(api.calculatePrice.mock.calls.at(-1)[0].complementAmountOverride).toBe(85));
  expect(api.calculatePrice.mock.calls.at(-1)[0].complementTypedAmount).toBeUndefined();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(api.updateReservation).toHaveBeenCalledTimes(1));
  const saved = api.updateReservation.mock.calls[0][1];
  expect(saved.complementAmountOverride).toBe(85);
  expect(saved.complementTypedAmount).toBeUndefined();
});

test('rule 13 — a save while the typed total is being converted stores nothing', async () => {
  let release;
  api.calculatePrice.mockImplementation((body) => (body.complementTypedAmount != null
    ? new Promise((resolve) => { release = () => resolve(quoteOf(body)); })
    : Promise.resolve(quoteOf(body))));
  openPage();
  await arrivalField(FICHE.startDate);
  await typeTotal('85');
  await waitFor(() => expect(release).toBeTypeOf('function'));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(api.updateReservation).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(api.calculatePrice.mock.calls.at(-1)[0].complementAmountOverride).toBe(85));
});
