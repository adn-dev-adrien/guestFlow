// specs/resources/outside-booking-fiche-page.md rules 15-18 — closing the visit's mini SAS from the Accueil's phone card must leave it closed: the dialog renders in a portal, and React
// events bubble through portals, so it lives outside the clickable card (as `VisitRow` does) instead of reopening on the ✕ / backdrop click.
import React from 'react';
import { createPortal } from 'react-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import { VisitCard, VisitRow } from '../DashboardVisitRow';

vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../ResourceArrivalDialog', () => ({
  default: ({ onClose }) => createPortal(<button type="button" onClick={onClose}>Fermer le SAS</button>, document.body),
}));

const ITEM = { id: 9, time: '18:00', resourceName: 'Bain nordique', displayName: 'Dupont', party: '2 pers.', arrivalSasDone: false, arrivalSasLock: null, cardState: null };

test('the phone card: opening the SAS then closing it leaves it closed', () => {
  render(<MemoryRouter><VisitCard item={ITEM} receptionMode onChanged={vi.fn()} /></MemoryRouter>);
  fireEvent.click(screen.getByText('Dupont'));
  fireEvent.click(screen.getByRole('button', { name: 'Fermer le SAS' }));
  expect(screen.queryByRole('button', { name: 'Fermer le SAS' })).toBeNull();
});

test('the desktop row: opening the SAS then closing it leaves it closed', () => {
  render(<MemoryRouter><table><tbody><VisitRow item={ITEM} receptionMode onChanged={vi.fn()} /></tbody></table></MemoryRouter>);
  fireEvent.click(screen.getByText('Dupont'));
  fireEvent.click(screen.getByRole('button', { name: 'Fermer le SAS' }));
  expect(screen.queryByRole('button', { name: 'Fermer le SAS' })).toBeNull();
});
