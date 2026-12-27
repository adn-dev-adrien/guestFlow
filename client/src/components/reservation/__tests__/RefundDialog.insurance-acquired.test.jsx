import React from 'react';
import { render, screen } from '@testing-library/react';
import RefundDialog from '../RefundDialog';
import { vi } from 'vitest';
import { withCaps } from './refundDialogFake';

// specs/payments/cancellation-insurance.md rule 38 — la prime d'une annulation reste acquise : la ligne le dit, elle reste cochable à la main.

const LINES = [
  { key: 'opt:5', label: 'Assurance annulation', bucket: 'options', quantity: 1, unitPrice: 65, billedTtc: 65, refundedTtc: 0, requalifiedTtc: 0, refundableTtc: 65, vatRate: 10, acquired: true },
  { key: 'accommodation', label: 'Hébergement', bucket: 'accommodation', quantity: null, unitPrice: null, billedTtc: 110, refundedTtc: 0, requalifiedTtc: 0, refundableTtc: 110, vatRate: 10 },
];

test('la ligne d’assurance d’un séjour annulé est annoncée conservée et reste cochable', () => {
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={withCaps(LINES)} onSubmit={vi.fn()} />);
  expect(screen.getByText('Facturé 65,00 € · conservée par l’établissement')).toBeInTheDocument();
  expect(screen.getByText('Facturé 110,00 €')).toBeInTheDocument();
  expect(screen.getByLabelText(/Assurance annulation/)).toBeEnabled();
});
