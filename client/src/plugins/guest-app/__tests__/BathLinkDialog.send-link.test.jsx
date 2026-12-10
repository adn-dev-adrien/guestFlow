// specs/guest-app/guest-app-link-email.md rules 4-6 — « Envoyer par e-mail » of the fiche « Passage »'s « Lien Mon bain »: it replaces « Envoyer la confirmation », asks first, sends the app link
// through the booking's own route, and says why when there is no address or the server refuses.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import BathLinkDialog from '../BathLinkDialog';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({
  default: {
    getBathLink: vi.fn(), regenerateBathLink: vi.fn(), sendBathLink: vi.fn(),
  },
}));
const confirm = vi.fn();
vi.mock('../../sdk', async () => {
  const { default: FormDialog } = await import('../../../components/FormDialog');
  return { FormDialog, useAppDialogs: () => ({ confirm }) };
});

const LINK = { url: 'https://bain.example.test/b/AAAAAAAAAAAAAAAAAAAAAA', qrDataUri: 'data:image/png;base64,AAAA', email: 'marie@example.test' };

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.getBathLink.mockResolvedValue(LINK);
  confirm.mockResolvedValue(true);
});

test('rules 4-5 — the click asks « Envoyer le lien ? » naming the address, then sends through the booking route and confirms', async () => {
  guestAppApi.sendBathLink.mockResolvedValue({ email: 'marie@example.test' });
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer par e-mail' }));
  expect(confirm).toHaveBeenCalledWith({ title: 'Envoyer le lien ?', message: 'Le lien de l’application part à marie@example.test.', confirmLabel: 'Envoyer', confirmColor: 'primary' });
  expect(await screen.findByText('Lien envoyé à marie@example.test.')).toBeInTheDocument();
  expect(guestAppApi.sendBathLink).toHaveBeenCalledWith(7);
});

test('rule 5 — nothing is sent while the confirmation is refused', async () => {
  confirm.mockResolvedValue(false);
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer par e-mail' }));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(guestAppApi.sendBathLink).not.toHaveBeenCalled();
});

test('rule 6 — without an address the button stays focusable with its reason, and a click does nothing', async () => {
  guestAppApi.getBathLink.mockResolvedValue({ ...LINK, email: null });
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  const send = await screen.findByRole('button', { name: 'Envoyer par e-mail' });
  expect(send).toHaveAttribute('aria-disabled', 'true');
  expect(send).not.toBeDisabled();
  expect(screen.getByText('Ce client n’a pas d’adresse e-mail.')).toBeInTheDocument();
  fireEvent.click(send);
  expect(confirm).not.toHaveBeenCalled();
});

test('rule 6 — a refusal of the server (template off) is printed under the button', async () => {
  guestAppApi.sendBathLink.mockRejectedValue(Object.assign(new Error('Le modèle « Lien de l’application » est désactivé.'), { status: 409 }));
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer par e-mail' }));
  expect(await screen.findByText('Le modèle « Lien de l’application » est désactivé.')).toBeInTheDocument();
  expect(screen.queryByText(/Lien envoyé/)).toBeNull();
});
