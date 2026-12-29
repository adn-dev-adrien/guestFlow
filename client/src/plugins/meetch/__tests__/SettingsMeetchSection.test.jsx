import React from 'react';
import { render, screen, fireEvent, waitFor, } from '@testing-library/react';

// specs/plugins/meetch-cancellation-insurance.md §6.1 — the « Assurance annulation (Meetch) » card: the server's
// rate, commission read-out, the products of a test, the field errors,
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

test('configured: what the guest pays and the commission, both from the server', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  renderSection();
  expect(await screen.findByText('Connectée — pré-production')).toBeInTheDocument();
  expect(screen.getByText('5,5 % du séjour')).toBeInTheDocument();
  expect(screen.getByText('Pour 1 000 € assurés : 55,00 € payés par le client, environ 15,14 € de commission.')).toBeInTheDocument();
  expect(screen.getByText('Souscriptions : 1 en attente · 0 en échec · 3 active(s)')).toBeInTheDocument();
  expect(screen.queryByText(/Marge|Premium au premier/)).not.toBeInTheDocument();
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

test('a refused commission lands under its field and the save throws', async () => {
  const message = 'Pourcentage entre 0 et 100, deux décimales au plus.';
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  pluginsApi.updateMeetchSettings.mockRejectedValue(Object.assign(new Error(message), { field: 'commissionPercent' }));
  const ref = React.createRef();
  renderSection(ref);
  fireEvent.change(await screen.findByLabelText('Commission Meetch (% de la prime HT)'), { target: { value: '101' } });
  await expect(ref.current.save()).rejects.toThrow(message);
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(pluginsApi.updateMeetchSettings).toHaveBeenCalledWith(expect.objectContaining({ commissionPercent: '101' }));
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
  const field = await screen.findByLabelText('Commission Meetch (% de la prime HT)');
  fireEvent.change(field, { target: { value: '9' } });
  expect(ref.current.isDirty()).toBe(true);
  await waitFor(() => ref.current.reset());
  await waitFor(() => expect(screen.getByLabelText('Commission Meetch (% de la prime HT)')).toHaveValue('30'));
  expect(ref.current.isDirty()).toBe(false);
});
