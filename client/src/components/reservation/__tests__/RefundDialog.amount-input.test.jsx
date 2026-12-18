import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import RefundDialog from '../RefundDialog';
import { withCaps, answer, echoPreview } from './refundDialogFake';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { previewReservationRefund: vi.fn() } }));
import { reservationsApi } from '../../../services/reservationsApi';

// specs/payments/reservation-refunds.md rule 37 — the amount is typed as text, never back-computes a
// fractional quantity, and a refusal says why next to the button (final review 2026-10-18, UI #1:
// 45 typed on « Linge de lit » 28 € set the stepper to 6.43 and the button greyed without a reason).

const LINES = [
  { key: 'opt:3', label: 'Linge de lit', bucket: 'options', quantity: 4, unitPrice: 7, billedTtc: 28, refundedTtc: 0, refundableTtc: 28, vatRate: 10 },
];

const preview = reservationsApi.previewReservationRefund;
beforeEach(() => {
  vi.clearAllMocks();
  preview.mockImplementation(echoPreview(LINES));
});

function setup() {
  const onSubmit = vi.fn().mockResolvedValue();
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={withCaps(LINES)} onSubmit={onSubmit} />);
  return { onSubmit, user: userEvent.setup() };
}

async function typeAmount(user, text) {
  const field = screen.getByLabelText('Montant');
  await user.clear(field);
  await user.type(field, text);
}

test('rule 37 — the ceiling shows before typing', async () => {
  const { user } = setup();
  await user.click(screen.getByRole('checkbox'));
  expect(screen.getByText('Max 28,00 €')).toBeInTheDocument();
  expect(screen.getByLabelText('Montant')).toHaveAttribute('inputmode', 'decimal');
});

test('rule 37 — 45 € on a 28 € line: no 6.43, the server\'s refusal next to the button', async () => {
  const { user } = setup();
  preview.mockResolvedValue(answer([['opt:3', 45, null, true]], { refusal: { tone: 'error', code: 'REFUND_EXCEEDS_LINE', text: 'Linge de lit : dépasse le remboursable de 17,00 €.' } }));
  await user.click(screen.getByRole('checkbox'));
  await typeAmount(user, '45');
  expect(screen.queryByDisplayValue(/6[.,]43/)).not.toBeInTheDocument();
  expect(await screen.findByText('Montant libre')).toBeInTheDocument();
  expect(await screen.findByRole('alert')).toHaveTextContent('Linge de lit : dépasse le remboursable de 17,00 €.');
  expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeDisabled();
});

test('rule 37 — « 12,5 » is accepted and sent as 12,50 € without a quantity', async () => {
  const { user, onSubmit } = setup();
  await user.click(screen.getByRole('checkbox'));
  await typeAmount(user, '12,5');
  expect(await screen.findByText('− 12,50 €')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Enregistrer le remboursement' }));
  expect(onSubmit.mock.calls[0][0].lines).toEqual([{ key: 'opt:3', amountTtc: 12.5 }]);
});

test('rule 37 — a whole number of units moves the stepper to that count', async () => {
  const { user, onSubmit } = setup();
  await user.click(screen.getByRole('checkbox'));
  await typeAmount(user, '14');
  expect(await screen.findByDisplayValue('2')).toBeInTheDocument();
  expect(screen.queryByText('Montant libre')).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Enregistrer le remboursement' }));
  expect(onSubmit.mock.calls[0][0].lines).toEqual([{ key: 'opt:3', amountTtc: 14 }]);
});

test('rule 37 — an unreadable amount blocks the save and says so', async () => {
  const { user } = setup();
  await user.click(screen.getByRole('checkbox'));
  await typeAmount(user, 'abc');
  expect(screen.getByRole('alert')).toHaveTextContent('Montant illisible.');
  expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeDisabled();
  // The server is never asked about a text that is not an amount.
  expect(preview.mock.calls.every(([, body]) => body.lines.every((l) => l.amountTtc !== null))).toBe(true);
});
