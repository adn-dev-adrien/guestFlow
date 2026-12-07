// specs/guest-app/guest-app-bath-session-access.md rule 4 — the fiche « Passage »'s « Lien Mon bain »: the QR, copy, « Régénérer le lien » (confirmed first), and « Envoyer la confirmation » — on the
// operator's click, disabled with its reason without an address; the server's refusals are said as they are.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import BathLinkDialog from '../BathLinkDialog';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({
  default: { getBathLink: vi.fn(), regenerateBathLink: vi.fn(), sendBathConfirmation: vi.fn() },
}));
const confirm = vi.fn();
vi.mock('../../sdk', async () => {
  const { default: FormDialog } = await import('../../../components/FormDialog');
  return { FormDialog, useAppDialogs: () => ({ confirm }) };
});

const LINK = {
  url: 'https://bain.example.test/b/AAAAAAAAAAAAAAAAAAAAAA', qrDataUri: 'data:image/png;base64,AAAA', createdAt: '2026-12-07T10:00:00Z', email: 'marie@example.test', // date-literal-ok: the suite hands its own clock, never the real today
};

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.getBathLink.mockResolvedValue(LINK);
  confirm.mockResolvedValue(true);
});

test('rule 4 — the dialog shows the QR and the actions, read for the booking', async () => {
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  expect(await screen.findByAltText('QR du lien Mon bain')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copier le lien' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Régénérer le lien' })).toBeInTheDocument();
  expect(guestAppApi.getBathLink).toHaveBeenCalledWith(7);
});

test('rule 4 — « Régénérer le lien » asks first, then shows the new link', async () => {
  guestAppApi.regenerateBathLink.mockResolvedValue({ ...LINK, qrDataUri: 'data:image/png;base64,BBBB' });
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Régénérer le lien' }));
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Régénérer le lien ?', confirmLabel: 'Régénérer' }));
  await waitFor(() => expect(guestAppApi.regenerateBathLink).toHaveBeenCalledWith(7));
  await waitFor(() => expect(screen.getByAltText('QR du lien Mon bain').getAttribute('src')).toBe('data:image/png;base64,BBBB'));
});

test('rule 4 — « Envoyer la confirmation » sends on the click and says to whom; nothing is sent before', async () => {
  guestAppApi.sendBathConfirmation.mockResolvedValue({ sent: true, email: 'marie@example.test' });
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  const send = await screen.findByRole('button', { name: 'Envoyer la confirmation' });
  expect(guestAppApi.sendBathConfirmation).not.toHaveBeenCalled();
  fireEvent.click(send);
  expect(await screen.findByText('Confirmation envoyée à marie@example.test.')).toBeInTheDocument();
  expect(guestAppApi.sendBathConfirmation).toHaveBeenCalledWith(7);
});

test('rule 4 — without an e-mail address the button is disabled with its reason, and a refusal is shown as the server says it', async () => {
  guestAppApi.getBathLink.mockResolvedValue({ ...LINK, email: null });
  const { unmount } = render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  expect(await screen.findByRole('button', { name: 'Envoyer la confirmation' })).toBeDisabled();
  expect(screen.getByText('Cette séance n’a pas d’adresse e-mail.')).toBeInTheDocument();
  unmount();
  guestAppApi.getBathLink.mockRejectedValue(Object.assign(new Error('Cette ressource n’est pas dans l’application Mon bain.'), { status: 409 }));
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  expect(await screen.findByText('Cette ressource n’est pas dans l’application Mon bain.')).toBeInTheDocument();
});
