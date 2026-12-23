// specs/platforms/airbnb-contact-userscript.md rule 20 — the applied banner asks for the phone only while the client has none.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { BASE } from './intakeFixtures';

const api = vi.hoisted(() => ({ getAirbnbIntakeForReservation: vi.fn(), applyAirbnbIntake: vi.fn(), dismissAirbnbIntake: vi.fn() }));
vi.mock('../../sdk', async () => ({ api, IntakeBanner: (await vi.importActual('../../../components/IntakeBanner')).default }));

import IntakeBanner from '../IntakeBanner';

afterEach(() => vi.clearAllMocks());

test('without a phone on the client: « Téléphone : ouvrir la réservation sur Airbnb. », no word about the e-mail', async () => {
  api.getAirbnbIntakeForReservation.mockResolvedValue({ intake: { ...BASE, clientHasPhone: false } });
  render(<IntakeBanner reservationId={22326} />);
  expect(await screen.findByText(/Rempli depuis l’e-mail Airbnb du 24\/10\. Téléphone : ouvrir la réservation sur Airbnb\./)).toBeInTheDocument();
  expect(screen.queryByText(/e-mail à reprendre/)).not.toBeInTheDocument();
});

test('with a phone on the client: nothing more than where the fiche came from', async () => {
  api.getAirbnbIntakeForReservation.mockResolvedValue({ intake: { ...BASE, clientHasPhone: true } });
  render(<IntakeBanner reservationId={22326} />);
  const line = await screen.findByText(/Rempli depuis l’e-mail Airbnb du 24\/10\./);
  expect(line).not.toHaveTextContent('Téléphone');
});
