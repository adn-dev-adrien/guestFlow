// specs/resources/outside-booking-client-record.md rule 2 — the visitor is gone: the planning card names the client and shows no visitor phone, even when the stored column still holds one.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import PlanningResourceCard from '../PlanningResourceCard';

// The plugins' slots need the auth context: this card renders none of them here.
vi.mock('../../sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));
vi.mock('../../../api', () => ({ default: {} }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: () => null }));

const BOOKING = {
  // date-literal-ok: an address to follow, never compared with today
  id: 12, resourceId: 3, resourceName: 'Bain nordique', date: '2026-11-20', startTime: '18:00', endTime: '19:00',
  displayName: 'Claire Martin', clientPhone: '0699887766', paid: false, external: true, arrivalSasDone: false,
};

test('rule 2 — a legacy visitor phone left in the row is not shown on the planning card', () => {
  render(
    <MemoryRouter initialEntries={['/planning']}>
      <PlanningResourceCard entry={{ key: 'rb-12', time: '18:00', kind: 'booking', item: BOOKING }} reload={vi.fn()} onOpenReservation={vi.fn()} />
    </MemoryRouter>,
  );
  expect(screen.getByText('Claire Martin')).toBeInTheDocument();
  expect(screen.queryByText(/0699887766/)).toBeNull();
});
