import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

// specs/payments/cancellation-insurance.md rule 36 — « TVA de la marge »: a rate the server refuses is told under the field.

vi.mock('../../../services/pluginsApi', () => ({
  __esModule: true, pluginsApi: {
    getNeatSettings: vi.fn(),
    updateNeatSettings: vi.fn(),
    testNeatConnection: vi.fn(),
    getNeatDiscovery: vi.fn(),
    updateNeatSelection: vi.fn(),
    updateNeatMapping: vi.fn(),
  },
}));

import { pluginsApi } from '../../../services/pluginsApi';
import DialogProvider from '../../../components/DialogProvider';
import SettingsNeatSection from '../SettingsNeatSection';
import { CONFIGURED_SETTINGS } from './neatSectionFixtures';

beforeEach(() => {
  vi.clearAllMocks();
  pluginsApi.getNeatSettings.mockResolvedValue(CONFIGURED_SETTINGS);
});

test('a refused rate shows the server\'s message under the field', async () => {
  pluginsApi.updateNeatSettings.mockRejectedValue(Object.assign(new Error('Réglages invalides.'), { errors: { marginVatRate: 'Taux de TVA invalide (0 à 99,99 %).' } }));
  const ref = React.createRef();
  render(<DialogProvider><SettingsNeatSection ref={ref} /></DialogProvider>);
  fireEvent.mouseDown(await screen.findByLabelText('TVA de la marge'));
  fireEvent.click(within(await screen.findByRole('listbox')).getByText('0 %'));
  await expect(ref.current.save()).rejects.toThrow();
  expect(await screen.findByText('Taux de TVA invalide (0 à 99,99 %).')).toBeInTheDocument();
});
