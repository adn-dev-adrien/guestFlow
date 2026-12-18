import React from 'react';
import { render, screen } from '@testing-library/react';

// specs/plugins/meetch-cancellation-insurance.md rule 22 — the block of a direct stay not subscribed yet, and the 0 €
// line that is not sold.

import { ReservationFormProvider } from '../../../components/reservation/ReservationFormContext';
import ExtrasSection from '../../../components/reservation/ExtrasSection';
import { makeMockContext } from '../../../components/reservation/__tests__/mockReservationForm';
import DialogProvider from '../../../components/DialogProvider';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/pluginsApi', () => ({ pluginsApi: { retryMeetchSubscription: vi.fn(), cancelMeetchSubscription: vi.fn() } }));

const INSURANCE = { id: 42, title: 'Assurance annulation', price: 3, priceType: 'per_night', isCancellationInsurance: 1 };
const BARE = {
  reference: null, premiumAmount: null, billedAmount: null, marginAmount: null, totalPercent: null,
  insuredAmount: null, currentInsuredAmount: null, lastError: null,
};

function renderExtras(meetch) {
  const context = makeMockContext({
    propertyOptions: [INSURANCE],
    displayableResources: [],
    form: { selectedOptions: [{ optionId: 42, quantity: 1, totalPrice: 23 }], customOptions: [], selectedResources: [] },
    pluginBlocks: { meetch },
    pluginLineContext: { reservationId: 71, guestName: 'Jean Dupont', locked: false },
  });
  render(<DialogProvider><ReservationFormProvider value={context}><ExtrasSection /></ReservationFormProvider></DialogProvider>);
}

test('a direct stay with no job yet: « en attente » and the server\'s caption, no action', async () => {
  renderExtras({ ...BARE, status: 'pending', warning: null, caption: 'Souscription au premier paiement reçu.' });
  expect(await screen.findByText('Meetch : en attente')).toBeInTheDocument();
  expect(screen.getByText('Souscription au premier paiement reçu.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Réessayer|Annuler chez/ })).not.toBeInTheDocument();
});

test('a line at 0 € that is not offered: the warning, no badge', async () => {
  renderExtras({ ...BARE, status: 'not_subscribed', warning: 'zero_amount', caption: null });
  expect(await screen.findByText('Assurance à 0 € : non souscrite')).toBeInTheDocument();
  expect(screen.queryByText(/Meetch :/)).not.toBeInTheDocument();
});
