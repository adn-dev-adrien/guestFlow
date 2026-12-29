// specs/platforms/abritel-mail-intake.md rule 7 — the home says which mails wait, with the listing number when unmapped.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import IntakeAlert from '../IntakeAlert';

const api = vi.hoisted(() => ({ getAbritelIntakeAlerts: vi.fn() }));
vi.mock('../../sdk', async () => ({
  api,
  displayDate: (iso) => iso.split('-').reverse().join('/'),
  AttentionCard: (await vi.importActual('../../../components/AttentionCard')).default,
  ReservationLinkLine: (await vi.importActual('../../../components/ReservationLinkLine')).default,
}));

test('one line per mail: the server’s reason, else the status', async () => {
  api.getAbritelIntakeAlerts.mockResolvedValue({ items: [
    // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
    { id: 1, bookingNumber: 'HA-ABC123', receivedAt: '2026-12-29T09:00:00.000Z', status: 'pending', error: 'Aucun logement n’est relié à l’annonce Abritel n°2577203' },
    // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
    { id: 2, bookingNumber: 'HA-DEF456', receivedAt: '2026-12-29T09:00:00.000Z', status: 'pending', error: null },
  ] });
  render(<MemoryRouter><IntakeAlert attention={{ count: 2, title: 'Mails Abritel à vérifier', severity: 'todo' }} /></MemoryRouter>);
  expect(await screen.findByText(/n°2577203/)).toBeInTheDocument();
  expect(screen.getByText(/aucune fiche sur ces dates/)).toBeInTheDocument();
});
