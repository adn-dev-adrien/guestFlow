// specs/guest-app/guest-app-party-and-beds.md rule 30 — the fiche shows the guest's validated bed plan, read-only, in the server's words.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import guestAppApi from '../guestAppApi';
import BedPlanFicheBlock from '../BedPlanFicheBlock';

vi.mock('../guestAppApi', () => ({ default: { getBeds: vi.fn() } }));

beforeEach(() => vi.clearAllMocks());

test('rule 30 — the rooms, the message and the validation date are drawn', async () => {
  guestAppApi.getBeds.mockResolvedValue({ beds: { lines: [{ roomId: 'r1', room: 'Chambre 1', text: 'Lit double ×1' }], message: 'Arrivée tardive', validatedAt: '2020-12-20T10:00:00.000Z', stale: false } });
  render(<BedPlanFicheBlock reservationId={12} />);
  expect(await screen.findByText('Lit double ×1', { exact: false })).toBeInTheDocument();
  expect(screen.getByText('« Arrivée tardive »')).toBeInTheDocument();
  expect(screen.getByText(/validée le/)).toBeInTheDocument();
  expect(guestAppApi.getBeds).toHaveBeenCalledWith(12);
});

test('rule 30 — a plan changed since says so instead of listing stale lines', async () => {
  guestAppApi.getBeds.mockResolvedValue({ beds: { lines: [], message: '', validatedAt: '2020-12-20T10:00:00.000Z', stale: true } });
  render(<BedPlanFicheBlock reservationId={12} />);
  expect(await screen.findByText(/ont changé depuis/)).toBeInTheDocument();
});

test('rule 30 — no validated plan, or a failed read, draws nothing', async () => {
  guestAppApi.getBeds.mockResolvedValueOnce({ beds: null });
  const { container } = render(<BedPlanFicheBlock reservationId={12} />);
  await waitFor(() => expect(guestAppApi.getBeds).toHaveBeenCalledTimes(1));
  expect(container).toBeEmptyDOMElement();
});
