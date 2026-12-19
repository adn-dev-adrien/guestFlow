// specs/plugins/plugins-phase-3a-online-payment.md rule 25 — without online payment, « Envoyer la demande »
// stays on a row « à demander » and opens the request as an email in the send dialog, for the
// operator to read before it leaves; the reason is said in one short line.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DialogProvider from '../DialogProvider';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getPaymentDeadlines: vi.fn(), snoozePaymentDeadline: vi.fn(), remindPaymentDeadline: vi.fn() } }));
vi.mock('../../services/emailsApi', () => ({ __esModule: true, emailsApi: { getEmailTemplates: vi.fn(), previewEmail: vi.fn(), sendEmail: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { cancelReservation: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import { emailsApi } from '../../services/emailsApi';
import PaymentDeadlinesAlert from '../PaymentDeadlinesAlert';

// The home's subject this card draws (specs/planning/shell-and-home-day-first.md rule 6 — server-made).
const ATTENTION = { key: 'payment-deadlines', severity: 'todo', count: 1, title: 'Échéances de paiement', detail: '1 en retard' };

const ROW = {
  reservationId: 22270, state: 'balance_to_request', severity: 'warning', clientName: 'Marie Dupont', clientEmail: 'marie@example.com',
  propertyName: 'Gite', startDate: '2026-11-20', endDate: '2026-11-25', depositDue: 0, balanceDue: 640, totalDue: 640,
  dueDate: '2026-10-02', daysLate: 16, canCancel: false, canRemind: true, remindType: 'balance', requestSent: false,
  remindByEmail: true, remindTemplateId: 31, remindNote: 'Aucun paiement en ligne : demande par e-mail.',
};

beforeEach(() => {
  vi.clearAllMocks();
  dashboardApi.getPaymentDeadlines.mockResolvedValue({ rows: [ROW] });
  emailsApi.getEmailTemplates.mockResolvedValue([{ id: 31, name: 'Relance solde', dayOffset: 0, whenLabel: 'Échéance du solde', enabled: 1 }]);
  emailsApi.previewEmail.mockResolvedValue({ to: 'marie@example.com', subject: 'Votre solde', body: 'Contactez-nous pour le règlement.', missingVariables: [] });
  emailsApi.sendEmail.mockResolvedValue({ ok: true });
});

test('rule 25: « Envoyer la demande » opens the request email, not a payment link', async () => {
  const user = userEvent.setup();
  render(<DialogProvider><PaymentDeadlinesAlert attention={ATTENTION} /></DialogProvider>);
  expect(await screen.findByText('Aucun paiement en ligne : demande par e-mail.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Envoyer la demande' }));
  expect(await screen.findByDisplayValue('Votre solde')).toBeInTheDocument();
  expect(emailsApi.previewEmail).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 22270, templateId: 31 }));
  expect(dashboardApi.remindPaymentDeadline).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: /^Envoyer$/ }));
  await waitFor(() => expect(emailsApi.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 22270, templateId: 31 })));
  await waitFor(() => expect(dashboardApi.getPaymentDeadlines).toHaveBeenCalledTimes(2));
});
