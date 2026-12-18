import React from 'react';
import { render, screen, fireEvent, waitFor, createEvent } from '@testing-library/react';

// specs/plugins/meetch-cancellation-insurance.md §6.1 — the « Assurance annulation (Meetch) » card: the server's
// total percentage and worked example, the live preview while typing, the products of a test, the field errors,
// the production base shown for Production only.

vi.mock('../../../services/pluginsApi', () => ({
  __esModule: true, pluginsApi: {
    getMeetchSettings: vi.fn(),
    updateMeetchSettings: vi.fn(),
    testMeetchConnection: vi.fn(),
    selectMeetchProduct: vi.fn(),
  },
}));

import { pluginsApi } from '../../../services/pluginsApi';
import DialogProvider from '../../../components/DialogProvider';
import SettingsMeetchSection from '../SettingsMeetchSection';
import { BASE_SETTINGS, CONFIGURED_SETTINGS, PRODUCTS } from './meetchFixtures';

function renderSection(ref) {
  return render(<DialogProvider><SettingsMeetchSection ref={ref} /></DialogProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  pluginsApi.getMeetchSettings.mockResolvedValue(BASE_SETTINGS);
});

test('unconfigured: badge, no formula, the rate is unknown', async () => {
  renderSection();
  expect(await screen.findByText('Non configurée')).toBeInTheDocument();
  expect(screen.getByText(/Taux Meetch inconnu/)).toBeInTheDocument();
  expect(screen.queryByText('Formule')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tester la connexion' })).toBeDisabled();
});

test('configured: the server\'s total percentage and worked example are shown', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  renderSection();
  expect(await screen.findByText('Connectée — pré-production')).toBeInTheDocument();
  expect(screen.getByText('6,5 % de l’hébergement')).toBeInTheDocument();
  expect(screen.getByText(/Hébergement de 1 000 € : 65,00 € facturés, 50,00 € reversés à Meetch, 15,00 € de marge\./)).toBeInTheDocument();
  expect(screen.getByText('Souscriptions : 1 en attente · 0 en échec · 3 active(s)')).toBeInTheDocument();
});

test('typing a margin previews rate + margin before saving', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  renderSection();
  const field = await screen.findByLabelText('Marge de revente (points)');
  fireEvent.change(field, { target: { value: '2' } });
  expect(screen.getByText('7 % de l’hébergement')).toBeInTheDocument();
  expect(screen.getByText(/70,00 € facturés, 50,00 € reversés à Meetch, 20,00 € de marge/)).toBeInTheDocument();
});

test('the production address is asked for Production only', async () => {
  renderSection();
  await screen.findByText('Non configurée');
  expect(screen.queryByLabelText('Adresse de l’API de production')).not.toBeInTheDocument();
  fireEvent.mouseDown(screen.getByLabelText('Environnement'));
  fireEvent.click(await screen.findByRole('option', { name: 'Production' }));
  expect(screen.getByLabelText('Adresse de l’API de production')).toBeInTheDocument();
});

test('a test lists the products; the choice is saved with the page (settings, then product)', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue({ ...CONFIGURED_SETTINGS, productId: '', productLabel: '', ready: false });
  pluginsApi.testMeetchConnection.mockResolvedValue({ ok: true, products: PRODUCTS });
  pluginsApi.selectMeetchProduct.mockResolvedValue(CONFIGURED_SETTINGS);
  const ref = React.createRef();
  renderSection(ref);
  fireEvent.click(await screen.findByRole('button', { name: 'Tester la connexion' }));
  expect(await screen.findByLabelText(/Premium · Acme Assurances · POL-1/)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/Multirisque/));
  expect(ref.current.isDirty()).toBe(true);
  await ref.current.save();
  expect(pluginsApi.selectMeetchProduct).toHaveBeenCalledWith('prod_2');
  expect(pluginsApi.updateMeetchSettings).not.toHaveBeenCalled();
});

test('a refused key shows the server\'s message and no product', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  pluginsApi.testMeetchConnection.mockRejectedValue(new Error('Clé refusée par Meetch.'));
  renderSection();
  fireEvent.click(await screen.findByRole('button', { name: 'Tester la connexion' }));
  expect(await screen.findByText('Clé refusée par Meetch.')).toBeInTheDocument();
});

test('a refused margin lands under its field and the save throws', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  pluginsApi.updateMeetchSettings.mockRejectedValue(Object.assign(new Error('Marge invalide (0 à 20 points, 2 décimales).'), { field: 'marginPoints' }));
  const ref = React.createRef();
  renderSection(ref);
  fireEvent.change(await screen.findByLabelText('Marge de revente (points)'), { target: { value: '25' } });
  await expect(ref.current.save()).rejects.toThrow('Marge invalide');
  expect(await screen.findByText('Marge invalide (0 à 20 points, 2 décimales).')).toBeInTheDocument();
  expect(pluginsApi.updateMeetchSettings).toHaveBeenCalledWith(expect.objectContaining({ marginPoints: '25' }));
});

test('another insurance plugin live: the card warns', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue({ ...CONFIGURED_SETTINGS, otherInsurancePlugin: true });
  renderSection();
  expect(await screen.findByText('Un autre plugin d’assurance est actif.')).toBeInTheDocument();
});

test('reset reverts the drafts', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  const ref = React.createRef();
  renderSection(ref);
  const field = await screen.findByLabelText('Marge de revente (points)');
  fireEvent.change(field, { target: { value: '9' } });
  expect(ref.current.isDirty()).toBe(true);
  await waitFor(() => ref.current.reset());
  await waitFor(() => expect(screen.getByLabelText('Marge de revente (points)')).toHaveValue('1.5'));
  expect(ref.current.isDirty()).toBe(false);
});
