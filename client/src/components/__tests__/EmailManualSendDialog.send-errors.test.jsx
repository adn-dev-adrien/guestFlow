// specs/emails/email-automation.md rule 15 — a failed send says what happened in French, next to the
// buttons: never a bare code (« EMAIL_SEND_FAILED ») nor the transport's own words. The « déjà
// envoyé » date is the server's Paris time (specs/emails/email-history-rolling-window.md rule 8).
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/emailsApi', () => ({ __esModule: true, emailsApi: { getEmailTemplates: vi.fn(), previewEmail: vi.fn(), sendEmail: vi.fn() } }));

import { emailsApi } from '../../services/emailsApi';
import EmailManualSendDialog from '../EmailManualSendDialog';
import { sendErrorMessage, SEND_FALLBACK } from '../../constants/emailSendErrors';

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplates.mockResolvedValue([{ id: 20, name: 'Séquence — J-2', dayOffset: -2, whenLabel: 'J-2', enabled: 1 }]);
  emailsApi.previewEmail.mockResolvedValue({ to: 'camille@example.fr', subject: 'À samedi', body: 'Bonjour Camille', missingVariables: [] });
});

async function sendWith(error) {
  emailsApi.sendEmail.mockRejectedValue(error);
  render(<EmailManualSendDialog open reservationId={5} defaultTemplateId={20} onClose={() => {}} />);
  await screen.findByDisplayValue('À samedi');
  await userEvent.setup().click(screen.getByRole('button', { name: /^Envoyer$/ }));
  return screen.findByRole('alert');
}

test('rule 15: the server\'s French reason is shown, the code never', async () => {
  const alert = await sendWith(Object.assign(new Error('Envoi refusé : limite quotidienne atteinte.'), { error: 'EMAIL_SEND_FAILED' }));
  expect(alert).toHaveTextContent('Envoi refusé : limite quotidienne atteinte.');
  expect(document.body.textContent).not.toMatch(/EMAIL_SEND_FAILED/);
});

test('rule 15: a bare code becomes a sentence', async () => {
  const alert = await sendWith(Object.assign(new Error('EMAIL_SEND_FAILED'), { error: 'EMAIL_SEND_FAILED' }));
  expect(alert).toHaveTextContent(SEND_FALLBACK);
  expect(sendErrorMessage({ error: 'CLIENT_NO_EMAIL', message: 'CLIENT_NO_EMAIL' })).toBe('Adresse destinataire manquante.');
});

test('rule 15: the template list reads the server\'s « Quand »', async () => {
  render(<EmailManualSendDialog open reservationId={5} defaultTemplateId={20} onClose={() => {}} />);
  expect(await screen.findByText('Séquence — J-2 (J-2)')).toBeInTheDocument();
});

test('specs/emails/email-history-rolling-window.md rule 8: « déjà envoyé » shows the server\'s Paris time', async () => {
  emailsApi.sendEmail.mockRejectedValue(Object.assign(new Error('ALREADY_SENT'), { error: 'ALREADY_SENT', sentAt: '2026-10-18 00:11:00', sentAtLabel: '18/10/2026 02:11' }));
  render(<EmailManualSendDialog open reservationId={5} defaultTemplateId={20} onClose={() => {}} />);
  await screen.findByDisplayValue('À samedi');
  await userEvent.setup().click(screen.getByRole('button', { name: /^Envoyer$/ }));
  expect(await screen.findByText('Cet e-mail a déjà été envoyé le 18/10/2026 02:11. Le renvoyer quand même ?')).toBeInTheDocument();
});

// specs/payments/payment-link-lifecycle.md rule 50 — a request e-mail sent from the dialog and refused 409 LINK_ALREADY_PAID has booked the payment: the dialog keeps the refusal on screen and asks
// its page to re-read the money (`onMoneyChanged`, the installment card's hook); any other refusal re-reads nothing, and `onSent` stays for a mail that left.
const PAID_BOOKED = 'Le lien en cours vient d’être payé : paiement enregistré, aucun nouveau lien créé.';

async function sendRefused(error) {
  emailsApi.sendEmail.mockRejectedValue(error);
  const onMoneyChanged = vi.fn();
  const onSent = vi.fn();
  render(<EmailManualSendDialog open reservationId={5} defaultTemplateId={20} onClose={() => {}} onSent={onSent} onMoneyChanged={onMoneyChanged} />);
  await screen.findByDisplayValue('À samedi');
  await userEvent.setup().click(screen.getByRole('button', { name: /^Envoyer$/ }));
  return { alert: await screen.findByRole('alert'), onMoneyChanged, onSent };
}

test('payment-link-lifecycle rule 50 — refused as already paid: the message stays and the page re-reads the money', async () => {
  const { alert, onMoneyChanged, onSent } = await sendRefused(Object.assign(new Error(PAID_BOOKED), { error: 'LINK_ALREADY_PAID', status: 409 }));
  expect(alert).toHaveTextContent(PAID_BOOKED);
  await waitFor(() => expect(onMoneyChanged).toHaveBeenCalledTimes(1));
  expect(onSent).not.toHaveBeenCalled();
});

test('payment-link-lifecycle rule 50 — another refusal re-reads nothing', async () => {
  const { onMoneyChanged } = await sendRefused(Object.assign(new Error('Prestataire de paiement injoignable : réessayer.'), { error: 'PROVIDER_UNREACHABLE', status: 502 }));
  expect(onMoneyChanged).not.toHaveBeenCalled();
});
