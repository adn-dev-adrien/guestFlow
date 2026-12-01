// specs/resources/outside-booking-fiche-page.md rule 29 — « Temps offert » in the Résumé tarifaire is ONE row: the label on the left, the stepper on the right, centred on each other.
import React from 'react';
import { vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { resetApi, renderFiche, mockMatchMedia } from './outsideBookingFixtures';

vi.mock('../../../api', async () => ({ __esModule: true, default: (await import('./outsideBookingFixtures')).apiMock }));
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: () => null }));

import OutsideBookingPage from '../OutsideBookingPage';

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

test('the label and the stepper share one non-wrapping row, vertically centred', async () => {
  renderFiche(OutsideBookingPage, '/passages/12');
  await screen.findByText('Modifier la séance', {}, { timeout: 5000 });
  const label = (await screen.findAllByText('Temps offert')).find((node) => node.tagName === 'P' || node.tagName === 'SPAN');
  const row = label.parentElement;
  const stepper = within(row).getByRole('group', { name: 'Temps offert' });
  expect(row).toContainElement(stepper);
  const style = getComputedStyle(row);
  expect([style.display, style.alignItems, style.flexWrap, style.justifyContent]).toEqual(['flex', 'center', 'nowrap', 'space-between']);
  expect(within(row).getByText('0 min')).toBeInTheDocument();
});
