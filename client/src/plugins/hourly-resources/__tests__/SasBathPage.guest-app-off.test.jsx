// specs/sas/arrival-sas-rework.md rule 41 — the « Bain nordique » page plans through the guest app: without it the page is read-only (booked view, reminder), no « Changer » / « Planifier ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi, test, expect } from 'vitest';

import SasBathPage from '../SasBathPage';
import { pluginsApi } from '../../../services/pluginsApi';

vi.mock('../../../services/pluginsApi', () => ({ pluginsApi: { pluginRequest: vi.fn() } }));
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));

const BOOKED = {
  persons: 4,
  personsLabel: '4 personnes',
  resources: [{
    resourceId: 3, name: 'Bain nordique', hoursRemaining: 0, sessions: [{
      // date-literal-ok: a label only, nothing compares it with today
      date: '2026-12-07', dayLabel: 'lun. 7 déc.', start: '18:00', startLabel: '18 h', durationLabel: '1 h', end: '19:00',
    }],
  }],
};
const NOT_BOOKED = { persons: 2, resources: [{ resourceId: 3, name: 'Bain nordique', hoursRemaining: 1, sessions: [] }] };

test('rule 41 — guest app off: the booked session is shown without « Changer »', () => {
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={vi.fn()} />);
  expect(screen.getByText('lun. 7 déc. · 18 h')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Changer' })).not.toBeInTheDocument();
});

test('rule 41 — guest app off: the unplanned reminder stays, without « Planifier » nor « Plus tard »', () => {
  render(<SasBathPage reservationId={9} data={NOT_BOOKED} onRefresh={vi.fn()} />);
  expect(screen.getByText('Bain nordique : aucune séance planifiée.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Planifier' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Plus tard' })).not.toBeInTheDocument();
  expect(pluginsApi.pluginRequest).not.toHaveBeenCalled();
});
