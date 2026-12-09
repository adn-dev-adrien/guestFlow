// specs/resources/outside-booking-fiche-page.md rules 15-18 and specs/planning/dashboard-upcoming-events.md rule 10 — closing a bath tile's SAS from the home must leave it closed: the dialog
// renders in a portal, and React events bubble through portals, so it lives outside the clickable tile instead of reopening on the ✕ / backdrop click.
import React from 'react';
import { createPortal } from 'react-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import DashboardBookingTile from '../DashboardBookingTile';

vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../ResourceArrivalDialog', () => ({
  default: ({ onClose }) => createPortal(<button type="button" onClick={onClose}>Fermer le SAS</button>, document.body),
}));
vi.mock('../ResourceDepartureDialog', () => ({
  default: ({ onClose }) => createPortal(<button type="button" onClick={onClose}>Fermer le départ</button>, document.body),
}));

const ITEM = {
  id: 9, resourceName: 'Bain nordique', displayName: 'Dupont', startTime: '18:00', endTime: '19:00', party: '2 pers.', arrivalSasDone: true, arrivalSasLock: null, departureSasLock: null,
};
const event = (kind) => ({
  key: `booking-9-${kind}`, kind, date: 'x', time: '18:00', done: false, place: 'Bain nordique', item: ITEM, sas: { side: kind, done: false, lock: null },
});

test('the arrival tile: opening the SAS then closing it leaves it closed', () => {
  render(<MemoryRouter><DashboardBookingTile event={event('arrival')} receptionMode onChanged={vi.fn()} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fermer le SAS' }));
  expect(screen.queryByRole('button', { name: 'Fermer le SAS' })).toBeNull();
});

test('the departure tile: opening the SAS then closing it leaves it closed', () => {
  render(<MemoryRouter><DashboardBookingTile event={event('departure')} receptionMode onChanged={vi.fn()} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Départ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fermer le départ' }));
  expect(screen.queryByRole('button', { name: 'Fermer le départ' })).toBeNull();
});
