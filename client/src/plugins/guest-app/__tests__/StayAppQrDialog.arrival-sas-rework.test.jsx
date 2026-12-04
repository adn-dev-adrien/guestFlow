// specs/sas/arrival-sas-rework.md rules 1, 19 — the fiche's « QR Mon séjour » dialog: the QR, the purpose line, share / copy and regenerate.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import StayAppQrDialog from '../StayAppQrDialog';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({ default: { getStayLink: vi.fn(), regenerateStayLink: vi.fn() } }));
vi.mock('../../sdk', async () => {
  const { default: FormDialog } = await import('../../../components/FormDialog');
  return { FormDialog, useAppDialogs: () => ({ confirm: vi.fn().mockResolvedValue(true) }) };
});

const LINK = { url: 'https://sejour.example.test/s/AAAA', qrDataUri: 'data:image/png;base64,AAAA' };

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.getStayLink.mockResolvedValue(LINK);
});

test('rule 19 — the dialog shows the QR, the purpose line and the actions', async () => {
  render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  expect(await screen.findByAltText('QR du lien Mon séjour')).toBeInTheDocument();
  expect(screen.getByText('QR Code de l’application « Mon Séjour »')).toBeInTheDocument();
  expect(screen.getByText('Commander le petit déjeuner, les repas et les boissons, piloter le portail et la domotique.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Copier le lien|Partager/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Régénérer le lien' })).toBeInTheDocument();
  expect(guestAppApi.getStayLink).toHaveBeenCalledWith(42);
});

test('rule 19 — « Régénérer le lien » shows the new link', async () => {
  guestAppApi.regenerateStayLink.mockResolvedValue({ ...LINK, qrDataUri: 'data:image/png;base64,BBBB' });
  render(<StayAppQrDialog open onClose={() => {}} reservationId={42} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Régénérer le lien' }));
  await waitFor(() => expect(guestAppApi.regenerateStayLink).toHaveBeenCalledWith(42));
  await waitFor(() => expect(screen.getByAltText('QR du lien Mon séjour').getAttribute('src')).toBe('data:image/png;base64,BBBB'));
});

test('« Fermer » closes the dialog', async () => {
  const onClose = vi.fn();
  render(<StayAppQrDialog open onClose={onClose} reservationId={42} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fermer' }));
  expect(onClose).toHaveBeenCalled();
});
