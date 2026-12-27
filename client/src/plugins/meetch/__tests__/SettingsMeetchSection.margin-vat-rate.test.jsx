import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

// specs/payments/cancellation-insurance.md rule 36 — « TVA de la marge »: 20 % until the operator picks another rate; the premium sent to the insurer is exempt.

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
import { CONFIGURED_SETTINGS } from './meetchFixtures';

beforeEach(() => {
  vi.clearAllMocks();
  pluginsApi.getMeetchSettings.mockResolvedValue(CONFIGURED_SETTINGS);
});

test('the margin VAT rate reads 20 % by default and a new choice is saved with the connection', async () => {
  pluginsApi.updateMeetchSettings.mockResolvedValue({ ...CONFIGURED_SETTINGS, marginVatRate: 10 });
  const ref = React.createRef();
  render(<DialogProvider><SettingsMeetchSection ref={ref} /></DialogProvider>);
  const field = await screen.findByLabelText('TVA de la marge');
  expect(field).toHaveTextContent('20 %');
  expect(ref.current.isDirty()).toBe(false);
  fireEvent.mouseDown(field);
  fireEvent.click(within(await screen.findByRole('listbox')).getByText('10 %'));
  expect(ref.current.isDirty()).toBe(true);
  await ref.current.save();
  expect(pluginsApi.updateMeetchSettings).toHaveBeenCalledWith(expect.objectContaining({ marginVatRate: '10' }));
});

test('a refused rate shows the server\'s message under the field', async () => {
  pluginsApi.updateMeetchSettings.mockRejectedValue(Object.assign(new Error('Taux de TVA invalide (0 à 99,99 %).'), { field: 'marginVatRate' }));
  const ref = React.createRef();
  render(<DialogProvider><SettingsMeetchSection ref={ref} /></DialogProvider>);
  fireEvent.mouseDown(await screen.findByLabelText('TVA de la marge'));
  fireEvent.click(within(await screen.findByRole('listbox')).getByText('0 %'));
  await expect(ref.current.save()).rejects.toThrow();
  expect(await screen.findByText('Taux de TVA invalide (0 à 99,99 %).')).toBeInTheDocument();
});
