// specs/reservations/reservation-fiche-declutter.md rules 21, 23 — « Ajuster le prix » folds the adjusted price and the discounts of a stored reservation;
// the installment card is hidden when no plan exists and none can be created.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { renderFinance, dueRow, ledgerOf } from './ledgerFixtures';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const stored = (overrides = {}) => renderFinance({
  reservationId: 7, editingReservationId: 7, ledger: ledgerOf([dueRow('balance', 'Solde', 217.2)]), ...overrides,
});

test('folded: no field, « Actualiser tarifs » stays; « Ajuster le prix » opens the fields', async () => {
  const user = userEvent.setup();
  stored({ form: { platform: 'direct' } });
  expect(screen.queryByLabelText('Réduction (%)')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Actualiser tarifs' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Ajuster le prix' }));
  expect(screen.getByLabelText('Réduction (%)')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Replier' })).toHaveAttribute('aria-expanded', 'true');
});

test('a value set stays in plain text while folded', () => {
  stored({ form: { platform: 'direct', customPrice: 480, stayDiscountMode: 'percent', stayDiscountValue: '10', stayDiscountLabel: 'Fidélité' } });
  expect(screen.getByText(/Prix hébergement ajusté : 480,00/)).toBeInTheDocument();
  expect(screen.getByText('Réduction sur le séjour : 10 % · Fidélité')).toBeInTheDocument();
  expect(screen.queryByLabelText('Réduction (%)')).not.toBeInTheDocument();
});

test('a refusal of the discount unfolds the block and takes the toggle away', () => {
  stored({ form: { platform: 'direct', stayDiscountValue: '150' }, pricingQuote: { stayDiscountError: { message: 'Au plus 100 %.' } } });
  expect(screen.getByText('Au plus 100 %.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ajuster le prix' })).not.toBeInTheDocument();
});

test('a fiche being created shows the fields as before', () => {
  renderFinance({ reservationId: null, ledger: ledgerOf([dueRow('balance', 'Solde', 217.2)]), form: { platform: 'direct' } });
  expect(screen.getByLabelText('Réduction (%)')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ajuster le prix' })).not.toBeInTheDocument();
});

test('rule 23 — no plan and none can be created: no card; one that can be created keeps it', () => {
  const plan = (canCreate) => ({ eligible: true, canCreate, reason: 'x', installments: [], minCount: 2, maxCount: 6 });
  const { unmount } = stored({ installmentPlan: plan(false) });
  expect(screen.queryByText('Créer un échéancier')).not.toBeInTheDocument();
  unmount();
  stored({ installmentPlan: plan(true) });
  expect(screen.getByRole('button', { name: /échéancier/i })).toBeInTheDocument();
});
