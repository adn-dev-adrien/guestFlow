// specs/guest-app/guest-app-arrival-signal.md rule 15 — the planning chip « Arrivé 16 h 42 » on the card the server names; one read serves every card.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import guestAppApi from '../guestAppApi';
import ArrivalSignalChip, { forgetPendingSignals } from '../ArrivalSignalChip';

vi.mock('../guestAppApi', () => ({ default: { getPendingArrivalSignals: vi.fn() } }));

const SIGNALS = { signals: [{ reservationId: 12, chip: 'Arrivé 16 h 42' }, { resourceBookingId: 7, chip: 'Arrivé 18 h 42' }] };
const renderChip = (props) => render(<ThemeProvider theme={theme}><ArrivalSignalChip {...props} /></ThemeProvider>);

beforeEach(() => { vi.clearAllMocks(); forgetPendingSignals(); guestAppApi.getPendingArrivalSignals.mockResolvedValue(SIGNALS); });

test('rule 15 — a stay’s card and an outside bath’s card each read their own chip, from one read', async () => {
  renderChip({ reservationId: 12 });
  renderChip({ bookingId: 7 });
  expect(await screen.findByText('Arrivé 16 h 42')).toBeInTheDocument();
  expect(await screen.findByText('Arrivé 18 h 42')).toBeInTheDocument();
  expect(guestAppApi.getPendingArrivalSignals).toHaveBeenCalledTimes(1);
});

test('rule 15 — a card the server does not name, or a failed read, shows nothing', async () => {
  const { container } = renderChip({ reservationId: 99 });
  await waitFor(() => expect(guestAppApi.getPendingArrivalSignals).toHaveBeenCalledTimes(1));
  expect(container).toBeEmptyDOMElement();
  forgetPendingSignals();
  guestAppApi.getPendingArrivalSignals.mockRejectedValue(new Error('down'));
  const failed = renderChip({ reservationId: 12 });
  await waitFor(() => expect(guestAppApi.getPendingArrivalSignals).toHaveBeenCalledTimes(2));
  expect(failed.container).toBeEmptyDOMElement();
});

test('rule 15 — a signal sent while the planning is open shows within a minute', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    guestAppApi.getPendingArrivalSignals.mockResolvedValueOnce({ signals: [] });
    renderChip({ reservationId: 12 });
    await waitFor(() => expect(guestAppApi.getPendingArrivalSignals).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Arrivé 16 h 42')).not.toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(61 * 1000);
    expect(await screen.findByText('Arrivé 16 h 42')).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});
