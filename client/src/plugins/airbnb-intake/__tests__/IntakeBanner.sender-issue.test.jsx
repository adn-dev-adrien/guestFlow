// specs/platforms/airbnb-mail-intake.md rule 38 — the banner renders the server's reason why the sender was not recognised.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getAirbnbIntakeForReservation: vi.fn(), applyAirbnbIntake: vi.fn(), dismissAirbnbIntake: vi.fn() }));
vi.mock('../../sdk', async () => ({ api, IntakeBanner: (await vi.importActual('../../../components/IntakeBanner')).default }));

import IntakeBanner from '../IntakeBanner';

afterEach(() => vi.clearAllMocks());

const senderIssue = {
  title: 'Expéditeur non reconnu : signé par automated.airbnb.com',
  text: 'Le mail dit venir de automated@airbnb.com, mais il est signé par automated.airbnb.com et non par airbnb.com. Rien n’est rempli : vérifier la réservation HMABC12345 sur Airbnb, puis appliquer.',
  line: 'signé par automated.airbnb.com au lieu de airbnb.com',
};

test('an unrecognised sender: the server title and text, Appliquer and Ignorer, no domain button', async () => {
  api.getAirbnbIntakeForReservation.mockResolvedValue({ intake: { id: 1, receivedLabel: '14/10', code: 'HMABC12345', airbnbUrl: null, error: null, status: 'proposed', senderUnverified: true, senderIssue } });
  render(<IntakeBanner reservationId={22326} />);
  expect(await screen.findByText(senderIssue.title)).toBeInTheDocument();
  expect(screen.getByText(senderIssue.text)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Appliquer' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ignorer' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /domaine|accepter/i })).not.toBeInTheDocument();
});
