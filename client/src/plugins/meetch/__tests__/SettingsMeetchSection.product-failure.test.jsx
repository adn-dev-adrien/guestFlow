import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

// specs/plugins/meetch-cancellation-insurance.md §6.1 — a product choice that fails keeps the operator's radio and
// shows the server's message under « Formule »; a new connection saved in the same click does not lose the choice.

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
import { CONFIGURED_SETTINGS, PRODUCTS } from './meetchFixtures';

async function pickMultirisque(ref) {
  render(<DialogProvider><SettingsMeetchSection ref={ref} /></DialogProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Tester la connexion' }));
  fireEvent.click(await screen.findByLabelText(/Multirisque/));
}

beforeEach(() => {
  vi.clearAllMocks();
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  pluginsApi.testMeetchConnection.mockResolvedValue({ ok: true, products: PRODUCTS });
});

test('a refused product choice keeps the radio and shows the server\'s message under « Formule »', async () => {
  pluginsApi.selectMeetchProduct.mockRejectedValue(new Error('Clé refusée par Meetch.'));
  const ref = React.createRef();
  await pickMultirisque(ref);
  await expect(ref.current.save()).rejects.toThrow('Clé refusée par Meetch.');
  expect(await screen.findByText('Clé refusée par Meetch.', { selector: '.MuiAlert-message' })).toBeInTheDocument();
  expect(screen.getByLabelText(/Multirisque/)).toBeChecked();
  expect(ref.current.isDirty()).toBe(true);
});

test('a connection saved with the choice: the server forgot the product, the choice is still applied', async () => {
  pluginsApi.updateMeetchSettings.mockResolvedValue({ ...CONFIGURED_SETTINGS, productId: '', productLabel: '', ready: false });
  pluginsApi.selectMeetchProduct.mockResolvedValue(CONFIGURED_SETTINGS);
  const ref = React.createRef();
  await pickMultirisque(ref);
  fireEvent.change(screen.getByLabelText('Commission Meetch (% de la prime HT)'), { target: { value: '2' } });
  await ref.current.save();
  expect(pluginsApi.updateMeetchSettings).toHaveBeenCalled();
  expect(pluginsApi.selectMeetchProduct).toHaveBeenCalledWith('prod_2');
});
