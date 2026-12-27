// specs/gift-vouchers/gift-voucher-campaigns.md rule 67 — the closing step of the cards' back is an operator setting, shown with the server's value and saved as typed.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import GiftVoucherSettings from '../GiftVoucherSettings';
import { renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: { getSettings: vi.fn(), saveSettings: vi.fn(), catalogue: vi.fn() },
}));

const stored = { pageUrl: '', linkBase: 'bon-cadeau', backClosingLine: 'Savourez votre parenthèse' };

beforeEach(() => {
  vi.clearAllMocks();
  giftVouchersApi.getSettings.mockResolvedValue(stored);
  giftVouchersApi.saveSettings.mockResolvedValue(stored);
  giftVouchersApi.catalogue.mockResolvedValue({ elements: [] });
});

test('« Dernière étape » shows the stored sentence and is saved as typed', async () => {
  renderWithShell(<GiftVoucherSettings />);
  const field = await screen.findByLabelText('Dernière étape');
  expect(field).toHaveValue('Savourez votre parenthèse');
  await userEvent.clear(field);
  await userEvent.type(field, 'Savourez votre parenthèse en Drôme');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(giftVouchersApi.saveSettings).toHaveBeenCalled());
  expect(giftVouchersApi.saveSettings.mock.calls[0][0]).toMatchObject({ backClosingLine: 'Savourez votre parenthèse en Drôme' });
});
