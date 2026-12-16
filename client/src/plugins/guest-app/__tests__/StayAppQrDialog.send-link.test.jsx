// specs/guest-app/guest-app-link-email.md rules 3, 5-6 — « Envoyer par e-mail » of the fiche's « QR Mon séjour » dialog: the confirmation names the address, the send goes through the stay route,
// the success line and the refusals are said under the button, and a new link starts a fresh answer.
import React from 'react';
import {
  render, screen, waitFor, fireEvent, within,
} from '@testing-library/react';
import { vi } from 'vitest';

import StayAppQrDialog from '../StayAppQrDialog';
import guestAppApi from '../guestAppApi';
import { clickSendWhenReady } from './appLinkFixtures';

vi.mock('../guestAppApi', () => ({
  default: {
    getStayLink: vi.fn(), regenerateStayLink: vi.fn(), sendStayLink: vi.fn(),
  },
}));
const confirm = vi.fn();
vi.mock('../../sdk', async () => {
  const { default: FormDialog } = await import('../../../components/FormDialog');
  return { FormDialog, useAppDialogs: () => ({ confirm }) };
});

const LINK = { url: 'https://sejour.example.test/s/AAAA', qrDataUri: 'data:image/png;base64,AAAA', email: 'lina@example.test' };

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.getStayLink.mockResolvedValue(LINK);
  confirm.mockResolvedValue(true);
});

// The send is held open by the test, so « while sending » is a state the test controls rather than a race against the
// runner's clock. Every assertion on that state reads the send button itself (already held) — its aria-disabled and the
// spinner inside it — never a role query over the whole MUI dialog, which is what used to time out on a slow runner.
test('rules 3, 5 — « Envoyer par e-mail » asks, shows the spinner while sending, then says to whom', async () => {
  let release;
  guestAppApi.sendStayLink.mockReturnValue(new Promise((resolve) => { release = resolve; }));
  render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  expect(guestAppApi.sendStayLink).not.toHaveBeenCalled();

  const send = await clickSendWhenReady();
  expect(confirm).toHaveBeenCalledWith({ title: 'Envoyer le lien ?', message: 'Le lien de l’application part à lina@example.test.', confirmLabel: 'Envoyer', confirmColor: 'primary' });
  await waitFor(() => expect(guestAppApi.sendStayLink).toHaveBeenCalledWith(42));

  await waitFor(() => expect(send).toHaveAttribute('aria-disabled', 'true'));
  expect(within(send).getByRole('progressbar')).toBeInTheDocument();
  fireEvent.click(send);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(guestAppApi.sendStayLink).toHaveBeenCalledTimes(1);

  release({ email: 'lina@example.test' });
  expect(await screen.findByText('Lien envoyé à lina@example.test.')).toBeInTheDocument();
  expect(send).toHaveAttribute('aria-disabled', 'false');
  expect(within(send).queryByRole('progressbar')).toBeNull();
});

test('rule 5 — sending again asks again and sends again', async () => {
  guestAppApi.sendStayLink.mockResolvedValue({ email: 'lina@example.test' });
  render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  const send = await clickSendWhenReady();
  await screen.findByText('Lien envoyé à lina@example.test.');
  fireEvent.click(send);
  await waitFor(() => expect(guestAppApi.sendStayLink).toHaveBeenCalledTimes(2));
  expect(confirm).toHaveBeenCalledTimes(2);
});

test('rule 6 — no address: focusable, reasoned, silent on click; SMTP refusal is printed under the button', async () => {
  guestAppApi.getStayLink.mockResolvedValue({ ...LINK, email: null });
  const { unmount } = render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  const send = await screen.findByRole('button', { name: 'Envoyer par e-mail' });
  expect(send).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByText('Ce client n’a pas d’adresse e-mail.')).toBeInTheDocument();
  fireEvent.click(send);
  expect(confirm).not.toHaveBeenCalled();
  unmount();
  guestAppApi.getStayLink.mockResolvedValue(LINK);
  guestAppApi.sendStayLink.mockRejectedValue(Object.assign(new Error('L’e-mail n’a pas pu partir : le serveur d’e-mails n’est pas configuré.'), { status: 502 }));
  render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  await clickSendWhenReady();
  expect(await screen.findByText('L’e-mail n’a pas pu partir : le serveur d’e-mails n’est pas configuré.', {}, { timeout: 3000 })).toBeInTheDocument();
  expect(screen.queryByText(/Lien envoyé/)).toBeNull();
});

test('rule 6 — a link the server refuses offers no send', async () => {
  guestAppApi.getStayLink.mockRejectedValue(new Error('Ce séjour n’est pas une réservation en cours.'));
  render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  expect(await screen.findByText('Ce séjour n’est pas une réservation en cours.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Envoyer par e-mail' })).toBeNull();
});

test('rule 5 — a regenerated link starts a clean answer', async () => {
  guestAppApi.sendStayLink.mockResolvedValue({ email: 'lina@example.test' });
  guestAppApi.regenerateStayLink.mockResolvedValue({ ...LINK, qrDataUri: 'data:image/png;base64,BBBB' });
  render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  await clickSendWhenReady();
  await screen.findByText('Lien envoyé à lina@example.test.');
  fireEvent.click(screen.getByRole('button', { name: 'Régénérer le lien' }));
  await waitFor(() => expect(screen.queryByText('Lien envoyé à lina@example.test.')).toBeNull());
});

// specs/sas/arrival-sas-rework.md rules 1, 19 — the fiche's « QR Mon séjour » dialog: the QR, the purpose line, share / copy, open and regenerate (confirmed first).
test('arrival-sas-rework rule 19 — the dialog is titled « QR Code de l’application « Mon Séjour » »', async () => {
  render(<StayAppQrDialog open reservationId={42} />);
  expect(await screen.findByText('QR Code de l’application « Mon Séjour »')).toBeInTheDocument();
});

test('arrival-sas-rework rule 19 — « Fermer » closes the dialog', async () => {
  const onClose = vi.fn();
  render(<StayAppQrDialog open onClose={onClose} reservationId={42} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fermer' }));
  expect(onClose).toHaveBeenCalled();
});
