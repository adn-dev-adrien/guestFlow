// specs/guest-app/guest-bath-session-move.md rule 8 — a recap refused with SESSION_MOVE_LOCKED opens the existing confirmation « Déplacer quand même » / « Annuler »:
// confirmed, the draft goes again carrying `confirmHeatingMove: true` on the scheduling step; cancelled, the refusal stays and nothing else is sent.
import { screen, waitFor, fireEvent } from '@testing-library/react';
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
      optionId: 5, title: 'Panier gourmand', inComplement: 1, offered: 0, totalPrice: 20, originalTotalPrice: 20, unitPrice: 20, billedUnits: 1, quantity: 1,
    }],
  },
  cleaning: { included: true, price: null },
});
const locked = () => Object.assign(new Error('SESSION_MOVE_LOCKED'), { status: 409, error: 'SESSION_MOVE_LOCKED' });

async function toRecap() {
  vi.clearAllMocks();
  api.getReservationSas.mockResolvedValue(PAYLOAD);
  api.previewArrivalSas.mockImplementation((id, draft) => Promise.resolve(recapFor(PAYLOAD, draft)));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Prestations réservées');
  clickBtn('Suivant');
  await screen.findByText(/Total : 20,00 €/);
}

test('the refused recap asks once; « Annuler » leaves the refusal and sends nothing more', async () => {
  await toRecap();
  api.previewArrivalSas.mockRejectedValueOnce(locked());
  clickBtn('Offrir');
  expect(await screen.findByRole('button', { name: 'Déplacer quand même' })).toBeInTheDocument();
  const calls = api.previewArrivalSas.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Déplacer quand même' })).toBeNull());
  expect(api.previewArrivalSas.mock.calls.length).toBe(calls);
  expect(screen.getByText('Le bain est déjà en chauffe : confirmer pour le déplacer.')).toBeInTheDocument();
});
