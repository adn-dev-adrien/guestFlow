// specs/guest-app/guest-app-arrival-signal.md rule 15 — the fiche’s line « Arrivé à 16 h 42 (signalé par le client) »: the server’s sentence, nothing when the guest has not signalled.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import guestAppApi from '../guestAppApi';
import ArrivalSignalLine from '../ArrivalSignalLine';

vi.mock('../guestAppApi', () => ({ default: { getArrivalSignal: vi.fn() } }));

beforeEach(() => vi.clearAllMocks());

test('rule 15 — a reservation fiche says the hour the guest told the team, in the server’s words', async () => {
  guestAppApi.getArrivalSignal.mockResolvedValue({ signal: { line: 'Arrivé à 16 h 42 (signalé par le client)', chip: 'Arrivé 16 h 42' } });
  render(<ArrivalSignalLine reservationId={12} />);
  expect(await screen.findByText('Arrivé à 16 h 42 (signalé par le client)')).toBeInTheDocument();
  expect(guestAppApi.getArrivalSignal).toHaveBeenCalledWith('reservation', 12);
});

test('rule 15 — the « Passage » fiche of a bath reads its own booking', async () => {
  guestAppApi.getArrivalSignal.mockResolvedValue({ signal: { line: 'Arrivé à 18 h 42 (signalé par le client)' } });
  render(<ArrivalSignalLine bookingId={7} />);
  expect(await screen.findByText('Arrivé à 18 h 42 (signalé par le client)')).toBeInTheDocument();
  expect(guestAppApi.getArrivalSignal).toHaveBeenCalledWith('booking', 7);
});

test('rule 15 — no signal, or a failed read, draws nothing', async () => {
  guestAppApi.getArrivalSignal.mockResolvedValueOnce({ signal: null });
  const { container, rerender } = render(<ArrivalSignalLine reservationId={12} />);
  await waitFor(() => expect(guestAppApi.getArrivalSignal).toHaveBeenCalledTimes(1));
  expect(container).toBeEmptyDOMElement();
  guestAppApi.getArrivalSignal.mockRejectedValueOnce(new Error('down'));
  rerender(<ArrivalSignalLine reservationId={13} />);
  await waitFor(() => expect(guestAppApi.getArrivalSignal).toHaveBeenCalledTimes(2));
  expect(container).toBeEmptyDOMElement();
});
