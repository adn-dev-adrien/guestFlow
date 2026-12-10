// specs/guest-app/guest-app-bath-session-access.md rule 4 and guest-app-link-email.md rule 4 — the fiche « Passage »'s « Lien Mon bain »: the QR and the shared panel's buttons, read for the booking;
// a refusal of the link is said as the server says it. The send itself is tested in AppLinkPanel.send-link.test.jsx.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import BathLinkDialog from '../BathLinkDialog';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({
  default: { getBathLink: vi.fn(), regenerateBathLink: vi.fn(), sendBathLink: vi.fn() },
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

test('rule 4 — the dialog shows the QR and the actions, read for the booking; « Envoyer la confirmation » is gone', async () => {
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  expect(await screen.findByAltText('QR du lien Mon bain')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Copier le lien|Partager/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Régénérer le lien' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Envoyer par e-mail' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Envoyer la confirmation' })).toBeNull();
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

test('rule 4 — a refusal of the link is shown as the server says it', async () => {
  guestAppApi.getBathLink.mockRejectedValue(Object.assign(new Error('Cette ressource n’est pas dans l’application Mon bain.'), { status: 409 }));
  render(<BathLinkDialog open onClose={() => {}} bookingId={7} />);
  expect(await screen.findByText('Cette ressource n’est pas dans l’application Mon bain.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Envoyer par e-mail' })).toBeNull();
});
