import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, beforeEach } from 'vitest';

import SasResourceSchedulingPage from '../SasResourceSchedulingPage';
import { seedResourceBlocks } from '../scheduling';
import { payloadOf } from '../sasStep';
import api from '../../../api';

vi.mock('../../../api', () => ({ default: { getResourceFreeSlots: vi.fn() } }));

// specs/resources/per-person-equipment.md rule 19 (second sentence) — the arrival SAS « Planifier » step shows the count of equipment of each placed block (the article's name,
// from the server), starts it from the session's stored count, and sends it with the block; a resource with no equipment shows no field.

const DAY = {
  // date-literal-ok: a day label of a fixture, nothing compares it with today
  date: '2026-09-12', weekdayLabel: 'sam. 12 sept.', closed: false, occupancy: [], slots: [{ start: '16:00', end: '17:00', state: 'free', warm: false, supplement: 0 }],
};
const scheduling = (equipment) => ({
  applicable: true,
  resources: [{
    resourceId: 2,
    name: 'Bain nordique',
    hoursSold: 2,
    hoursPlaced: 1,
    hoursRemaining: 1,
    slotDuration: 60,
    minimumUsageMinutes: 60,
    sessions: [{ date: DAY.date, start: '16:00', end: '17:00', supplement: 0, equipment: 2 }],
    equipment,
    days: [DAY],
  }],
});

function Harness({ data }) {
  const [blocks, setBlocks] = useState(() => seedResourceBlocks(data));
  return (
    <>
      <SasResourceSchedulingPage
        reservationId={500}
        scheduling={data}
        blocks={blocks}
        onAdd={(b) => setBlocks((prev) => [...prev, b])}
        onRemove={() => {}}
        onEquipment={(block, count) => setBlocks((prev) => prev.map((b) => (b.start === block.start ? { ...b, equipment: count } : b)))}
      />
      <pre data-testid="payload">{JSON.stringify(payloadOf({ blocks }, data).blocks)}</pre>
    </>
  );
}

beforeEach(() => {
  api.getResourceFreeSlots.mockReset();
  api.getResourceFreeSlots.mockResolvedValue({ days: [DAY], supplement: 0, hoursRemaining: 1 });
});

test('rule 19 — a placed block shows the equipment count, starts at the stored one and goes to the commit payload when changed', async () => {
  render(<Harness data={scheduling({ label: 'Peignoir', max: 6 })} />);
  const field = await screen.findByLabelText('Peignoirs');
  expect(field).toHaveDisplayValue('2');
  expect(screen.getByTestId('payload').textContent).toContain('"equipment":2');
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter un peignoir' }));
  await waitFor(() => expect(screen.getByTestId('payload').textContent).toContain('"equipment":3'));
});

test('rule 2 — a resource with no equipment per person shows no count field and sends none', () => {
  render(<Harness data={{ ...scheduling(null), resources: [{ ...scheduling(null).resources[0], sessions: [{ date: DAY.date, start: '16:00', end: '17:00', supplement: 0 }] }] }} />);
  expect(screen.queryByLabelText(/Peignoir/)).toBeNull();
  expect(screen.getByTestId('payload').textContent).not.toContain('equipment');
});
