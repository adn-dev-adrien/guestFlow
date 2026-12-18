// specs/plugins/meetch-cancellation-insurance.md §3.4 rule 22, §6.2 — the status drawn under the fiche's insurance line.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { ReservationFormProvider } from '../../../components/reservation/ReservationFormContext';
import ExtrasSection from '../../../components/reservation/ExtrasSection';
import { makeMockContext } from '../../../components/reservation/__tests__/mockReservationForm';
import DialogProvider from '../../../components/DialogProvider';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/pluginsApi', () => ({ pluginsApi: { retryMeetchSubscription: vi.fn(), cancelMeetchSubscription: vi.fn() } }));

import { pluginsApi } from '../../../services/pluginsApi';

const INSURANCE = { id: 42, title: 'Assurance annulation', price: 3, priceType: 'per_night', isCancellationInsurance: 1 };

const ACTIVE = {
  status: 'active', reference: 'MT123', premiumAmount: 50, billedAmount: 65, marginAmount: 15, totalPercent: 6.5,
  insuredAmount: 1000, currentInsuredAmount: null, lastError: null, warning: null,
};

function renderExtras({ meetch = null, locked = false } = {}) {
  const context = makeMockContext({
    propertyOptions: [INSURANCE],
    displayableResources: [],
    form: { selectedOptions: [{ optionId: 42, quantity: 1, totalPrice: 23 }], customOptions: [], selectedResources: [] },
    pluginBlocks: { meetch },
    pluginLineContext: { reservationId: 71, guestName: 'Jean Dupont', locked },
  });
  render(
    <DialogProvider>
      <ReservationFormProvider value={context}><ExtrasSection /></ReservationFormProvider>
    </DialogProvider>,
  );
  return context;
}

beforeEach(() => vi.clearAllMocks());

test('no block: nothing is drawn', async () => {
  renderExtras();
  await screen.findByText('Assurance annulation');
  expect(screen.queryByText(/Meetch/)).not.toBeInTheDocument();
});

test('active: badge, caption with premium, margin and percentage, reference, cancel action', async () => {
  renderExtras({ meetch: ACTIVE });
  expect(await screen.findByText('Meetch : souscrite')).toBeInTheDocument();
  expect(screen.getByText(/Prime Meetch 50,00\s*€ · marge 15,00\s*€ · 6,5 % de l’hébergement/)).toBeInTheDocument();
  expect(screen.getByText('Référence MT123')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Annuler chez Meetch' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Réessayer maintenant' })).not.toBeInTheDocument();
});

test('pending: badge, no action', async () => {
  renderExtras({ meetch: { ...ACTIVE, status: 'pending', premiumAmount: null, reference: null } });
  expect(await screen.findByText('Meetch : en attente')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Réessayer|Annuler chez/ })).not.toBeInTheDocument();
});

test('cancelled: badge, no action', async () => {
  renderExtras({ meetch: { ...ACTIVE, status: 'cancelled' } });
  expect(await screen.findByText('Meetch : annulée')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Réessayer|Annuler chez/ })).not.toBeInTheDocument();
});

test('failed: the error and the retry action; the answer replaces the block', async () => {
  const context = renderExtras({ meetch: { ...ACTIVE, status: 'failed', reference: null, lastError: 'Montant refusé', premiumAmount: null } });
  expect(await screen.findByText('Meetch : en échec')).toBeInTheDocument();
  expect(screen.getByText('Montant refusé')).toBeInTheDocument();
  pluginsApi.retryMeetchSubscription.mockResolvedValue({ meetch: ACTIVE });
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer maintenant' }));
  await waitFor(() => expect(pluginsApi.retryMeetchSubscription).toHaveBeenCalledWith(71));
  await waitFor(() => expect(context.setPluginBlock).toHaveBeenCalledWith('meetch', ACTIVE));
});

test('amount changed: both amounts, for a manual adjustment', async () => {
  renderExtras({ meetch: { ...ACTIVE, warning: 'amount_changed', insuredAmount: 1000, currentInsuredAmount: 1200 } });
  expect(await screen.findByText(/Montant du séjour modifié depuis la souscription \(1.000,00\s*€ → 1.200,00\s*€\)/)).toBeInTheDocument();
});

test('dates not sent: the warning and the retry action', async () => {
  renderExtras({ meetch: { ...ACTIVE, warning: 'dates_not_sent' } });
  expect(await screen.findByText('Dates non transmises à Meetch.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Réessayer maintenant' })).toBeInTheDocument();
});

test('line removed while active: the warning, the policy still cancellable', async () => {
  renderExtras({ meetch: { ...ACTIVE, warning: 'line_removed_active' } });
  expect(await screen.findByText('Ligne retirée, police Meetch toujours active.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Annuler chez Meetch' })).toBeEnabled();
});

test('a locked fiche disables both actions', async () => {
  renderExtras({ meetch: { ...ACTIVE, warning: 'dates_not_sent' }, locked: true });
  expect(await screen.findByRole('button', { name: 'Annuler chez Meetch' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Réessayer maintenant' })).toBeDisabled();
});

test('cancel asks first, then calls the endpoint', async () => {
  const context = renderExtras({ meetch: ACTIVE });
  pluginsApi.cancelMeetchSubscription.mockResolvedValue({ meetch: { ...ACTIVE, status: 'cancelled' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Annuler chez Meetch' }));
  expect(await screen.findByText('Annuler la police Meetch de Jean Dupont ? Le client ne sera plus couvert.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Annuler la police' }));
  await waitFor(() => expect(pluginsApi.cancelMeetchSubscription).toHaveBeenCalledWith(71));
  await waitFor(() => expect(context.setPluginBlock).toHaveBeenCalledWith('meetch', { ...ACTIVE, status: 'cancelled' }));
});
