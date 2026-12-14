// specs/plugins/plugins-phase-p-productisation.md §3.D rules 20–23 — the start assistant: five steps, the
// server's refusal kept on its step, a failed plugin named, « Plus tard », the mobile layout.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/settingsApi', () => ({
  __esModule: true, settingsApi: {
    getOnboarding: vi.fn(),
    saveOnboardingCompany: vi.fn(),
    saveOnboardingProperty: vi.fn(),
    saveOnboardingPlugins: vi.fn(),
    completeOnboarding: vi.fn(),
    getOnboardingDefaultCapacity: vi.fn(),
  },
}));
const refresh = vi.fn().mockResolvedValue();
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ refresh }) }));

import { settingsApi } from '../../services/settingsApi';
import OnboardingPage from '../OnboardingPage';

const PLUGINS = [
  { id: 'website-booking', label: 'Réservation depuis le site', description: 'Le moteur.', allowed: true, plan: null, state: 'available', recommended: true },
  { id: 'sas', label: 'Arrivée et départ guidés', description: 'Le sas.', allowed: true, plan: null, state: 'available', recommended: true },
  { id: 'neat', label: 'Assurance annulation Neat', description: 'Assurance.', allowed: false, plan: 'Forfait Premium', state: 'available', recommended: false },
];

const QUESTIONS = [
  { id: 'options', label: 'Des options payantes à l’arrivée : repas, linge, sauna ou spa ?', answer: true, allowed: true, plan: null, hint: 'Active : Arrivée et départ guidés.' },
  { id: 'website', label: 'Un site internet qui prend des réservations ?', answer: true, allowed: true, plan: null, hint: 'Active : Réservation depuis le site.' },
  { id: 'payment', label: 'Encaisser en ligne, par lien de paiement ?', answer: false, allowed: false, plan: 'Forfait Premium', hint: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  settingsApi.getOnboarding.mockResolvedValue({ open: true, company: { name: '', email: '' }, plugins: PLUGINS, questions: QUESTIONS });
  settingsApi.completeOnboarding.mockResolvedValue({ open: false });
});

const renderPage = () => render(<MemoryRouter initialEntries={['/demarrage']}><OnboardingPage /></MemoryRouter>);
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Suivant' }));

test('a refusal keeps the step open with its messages; a valid step moves on', async () => {
  settingsApi.saveOnboardingCompany.mockRejectedValueOnce(Object.assign(new Error('x'), { errors: { name: 'Nom obligatoire', email: 'Adresse obligatoire' } }));
  renderPage();
  await screen.findByText('Étape 1 sur 5');
  next();
  expect(await screen.findByText('Nom obligatoire')).toBeInTheDocument();
  expect(screen.getByText('Étape 1 sur 5')).toBeInTheDocument();
  settingsApi.saveOnboardingCompany.mockResolvedValueOnce({});
  fireEvent.change(screen.getByLabelText(/Nom de l’entreprise/), { target: { value: 'Les Tilleuls' } });
  next();
  expect(await screen.findByText('Étape 2 sur 5')).toBeInTheDocument();
});

test('step 2: the capacity follows the server proposal for the beds; step 3 (rule 43): the answers go to the server, a failure is named', async () => {
  settingsApi.getOnboardingDefaultCapacity.mockImplementation(async (d, s) => ({ maxGuests: 2 * Number(d) + Number(s) }));
  settingsApi.saveOnboardingCompany.mockResolvedValue({});
  settingsApi.saveOnboardingProperty.mockResolvedValue({ id: 1 });
  settingsApi.saveOnboardingPlugins.mockResolvedValue({ results: [{ id: 'website-booking', ok: false, error: 'PLUGIN_MIGRATION_FAILED' }, { id: 'sas', ok: true }] });
  renderPage();
  await screen.findByText('Étape 1 sur 5');
  next();
  await screen.findByText('Étape 2 sur 5');
  fireEvent.change(screen.getByLabelText('Lits doubles'), { target: { value: '2' } });
  await waitFor(() => expect(screen.getByLabelText('Capacité')).toHaveValue(4));
  fireEvent.change(screen.getByLabelText('Lits simples'), { target: { value: '1' } });
  await waitFor(() => expect(screen.getByLabelText('Capacité')).toHaveValue(5));
  next();
  await screen.findByText('Étape 3 sur 5');
  expect(settingsApi.saveOnboardingProperty.mock.calls[0][0]).toMatchObject({ doubleBeds: '2', singleBeds: '1', maxGuests: '5' });
  expect(screen.getByRole('switch', { name: /Un site internet/ })).toBeChecked();
  expect(screen.getByRole('switch', { name: /Encaisser en ligne/ })).toBeDisabled();
  expect(screen.getByText('Forfait Premium')).toBeInTheDocument();
  next();
  expect(await screen.findByText('Non activé : Réservation depuis le site')).toBeInTheDocument();
  expect(settingsApi.saveOnboardingPlugins).toHaveBeenCalledWith({ options: true, website: true });
  expect(screen.getByText('Étape 3 sur 5')).toBeInTheDocument();
});

test('« Plus tard » closes the assistant', async () => {
  renderPage();
  await screen.findByText('Étape 1 sur 5');
  fireEvent.click(screen.getByRole('button', { name: 'Plus tard' }));
  await waitFor(() => expect(settingsApi.completeOnboarding).toHaveBeenCalled());
  expect(refresh).toHaveBeenCalled();
});

test('mobile: the primary action is full width', async () => {
  window.innerWidth = 375;
  renderPage();
  await screen.findByText('Étape 1 sur 5');
  const button = screen.getByRole('button', { name: 'Suivant' });
  expect(button.className).toMatch(/MuiButton/);
  expect(getComputedStyle(button).minHeight).toBe('44px');
});
