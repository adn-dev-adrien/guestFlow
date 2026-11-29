// specs/resources/resource-ignition-task.md rule 9 and specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 42 — a recap refused
// because a bath is already lit says the server's reason, not a generic refusal.
//
// One file per subject (CLAUDE.md §9). Fixtures live in ./sasFixtures.
import { screen } from '@testing-library/react';
import { vi } from 'vitest';

import api from '../../../api';
import { sasPayload, renderDialog, clickBtn } from './sasFixtures';
import { recapFor } from './sasPreviewFake';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../api', () => ({
  default: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    commitArrivalSas: vi.fn(),
    commitDepartureSas: vi.fn().mockResolvedValue({ ok: true }),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

const PAYLOAD = sasPayload({
  reservation: {
    cautionAmount: 0,
    complementAmount: 20,
    options: [{
      optionId: 5, title: 'Panier gourmand', inComplement: 1, offered: 0,
      totalPrice: 20, originalTotalPrice: 20, unitPrice: 20, billedUnits: 1, quantity: 1,
    }],
  },
  cleaning: { included: true, price: null },
});

test('a recap refused with SESSION_MOVE_LOCKED says why the bath cannot move', async () => {
  vi.clearAllMocks();
  api.getReservationSas.mockResolvedValue(PAYLOAD);
  api.previewArrivalSas.mockImplementation((id, draft) => Promise.resolve(recapFor(PAYLOAD, draft)));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Prestations réservées');
  clickBtn('Suivant');
  await screen.findByText(/Total : 20,00 €/);
  api.previewArrivalSas.mockRejectedValueOnce(Object.assign(new Error('SESSION_MOVE_LOCKED'), { status: 409, error: 'SESSION_MOVE_LOCKED' }));
  clickBtn('Offrir');
  expect(await screen.findByText('Le bain est déjà en chauffe : l’heure ne peut plus être changée.')).toBeInTheDocument();
  expect(screen.queryByText('Le récapitulatif est refusé.')).toBeNull();
});
