// specs/payments/quote-full-or-installments.md rules 8, 22-23 — the card's « Règlement » header (Paiement intégral / En 3 fois), the first installment
// named « Acompte », and the reference each row shows. The words and the reference come from the server; the card prints them.
import { render, screen, within } from '@testing-library/react';
import React from 'react';
import { vi } from 'vitest';
import DialogProvider from '../../DialogProvider';
import InstallmentPlanCard from '../InstallmentPlanCard';

vi.mock('../../../services/paymentsApi', () => ({ __esModule: true, paymentsApi: { sendInstallmentRequest: vi.fn() } }));
vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { putInstallments: vi.fn(), deleteInstallments: vi.fn(), markInstallmentPaid: vi.fn() } }));

const installment = (number, extra = {}) => ({
  id: 40 + number, number, dueDate: `2027-0${number}-10`, amount: 413, status: 'upcoming', statusLabel: 'À venir',
  editable: true, amountEditable: true, amountEdited: false, dateEdited: false, added: 0,
  paidDate: null, method: null, requestedAt: null, linkUrl: null, clamped: false,
  label: number === 1 ? 'Acompte' : `Échéance ${number}`, reference: `2026-12-004 ${number === 1 ? 'ACOMPTE' : `ECH${number}`}`, ...extra,
});
const plan = (over = {}) => ({
  eligible: true, canCreate: false, reason: null, countLocked: false, frozen: false, total: 1240, paid: 0, remaining: 1240, gap: 0, minCount: 2, maxCount: 12, count: 3,
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  canRequest: true, arrivalDate: '2027-06-14', settlement: { kind: 'installments', label: 'En 3 fois' },
  installments: [installment(1), installment(2), installment(3)], ...over,
});
const renderCard = (value) => render(
  <DialogProvider>
    // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
    <InstallmentPlanCard reservationId={7} plan={value} today="2026-12-13" disabled={false} onPlanChange={() => {}} onMoneyChanged={() => {}} />
  </DialogProvider>,
);

test('rule 22 — a plan reads « Règlement : En 3 fois »', () => {
  renderCard(plan());
  const header = screen.getByTestId('installment-settlement');
  expect(within(header).getByText('Règlement :')).toBeInTheDocument();
  expect(within(header).getByText('En 3 fois')).toBeInTheDocument();
});

test('rule 22 — without a plan it reads « Règlement : Paiement intégral », above the way to create one', () => {
  renderCard(plan({ installments: [], count: 0, canCreate: true, settlement: { kind: 'full', label: 'Paiement intégral' } }));
  expect(within(screen.getByTestId('installment-settlement')).getByText('Paiement intégral')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Créer un échéancier' })).toBeEnabled();
});

test('rules 8, 23 — the first row is the Acompte, each row gives the reference the guest writes on the transfer', () => {
  renderCard(plan());
  expect(screen.getByTestId('installment-note-1')).toHaveTextContent('Acompte · Libellé du virement : 2026-12-004 ACOMPTE');
  expect(screen.getByTestId('installment-note-2')).toHaveTextContent('Échéance 2 · Libellé du virement : 2026-12-004 ECH2');
  expect(screen.getByTestId('installment-note-3')).toHaveTextContent('Échéance 3 · Libellé du virement : 2026-12-004 ECH3');
});

test('rule 23 — a stay with no number yet shows the label alone', () => {
  renderCard(plan({ installments: [installment(1, { reference: null }), installment(2, { reference: null }), installment(3, { reference: null })] }));
  expect(screen.getByTestId('installment-note-1')).toHaveTextContent(/^Acompte$/);
});

test('an older payload without the new fields still renders', () => {
  renderCard(plan({ settlement: undefined, installments: [1, 2, 3].map((n) => ({ ...installment(n), label: undefined, reference: undefined })) }));
  expect(screen.queryByTestId('installment-settlement')).not.toBeInTheDocument();
  expect(screen.queryByTestId('installment-note-1')).not.toBeInTheDocument();
  expect(screen.getByTestId('installment-1')).toBeInTheDocument();
});
