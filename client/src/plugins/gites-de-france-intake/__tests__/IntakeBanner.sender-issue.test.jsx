// specs/platforms/gites-de-france-mail-intake.md rule 37 — the banner renders the server's reason why the sender was not recognised.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { BASE } from './intakeFixtures';

const api = vi.hoisted(() => ({ getGdfIntakeForReservation: vi.fn(), applyGdfIntake: vi.fn(), dismissGdfIntake: vi.fn() }));
vi.mock('../../sdk', async () => ({ api, formatCurrency: (n) => `${n} €`, IntakeBanner: (await vi.importActual('../../../components/IntakeBanner')).default }));

import IntakeBanner from '../IntakeBanner';

afterEach(() => vi.clearAllMocks());

const senderIssue = {
  title: 'Expéditeur non prouvé : mail sans signature',
  text: 'Le mail dit venir de resa@gdf07.com, mais il ne porte aucune signature : n’importe qui peut écrire cette adresse. Rien n’est rempli : vérifier le dossier 12345 sur Gîtes de France, puis appliquer.',
  line: 'sans signature (adresse resa@gdf07.com non prouvée)',
};

test('an unrecognised sender: the server title and text, Appliquer and Ignorer, no domain button', async () => {
  api.getGdfIntakeForReservation.mockResolvedValue({ intake: { ...BASE, status: 'proposed', senderUnverified: true, senderIssue } });
  render(<IntakeBanner reservationId={22308} />);
  expect(await screen.findByText(senderIssue.title)).toBeInTheDocument();
  expect(screen.getByText(senderIssue.text)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Appliquer' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ignorer' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /domaine|accepter/i })).not.toBeInTheDocument();
});
