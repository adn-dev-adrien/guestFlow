// specs/linen/bathrobe-stay-option.md rule 11bis — « Peignoirs » is a typed item of the J-2 confirmation order, listed after the others when a stored order does not hold it yet.
import React from 'react';
import { vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../api', () => ({
  default: {
    getEmailTexts: vi.fn(), saveEmailTexts: vi.fn(), getEmailReadiness: vi.fn(), previewEmailDraft: vi.fn(),
    getEmailMentions: vi.fn(), reorderEmailMentions: vi.fn(), saveConfirmationOrder: vi.fn(), getOptions: vi.fn(),
  },
}));
vi.mock('../../../components/DialogProvider', () => {
  const toast = { showSuccess: vi.fn(), showError: vi.fn() };
  return { useToast: () => toast, useAppDialogs: () => ({ confirm: vi.fn(), alert: vi.fn() }), default: ({ children }) => children };
});

import api from '../../../api';
import EmailTextsSettingsPage from '../EmailTextsSettingsPage';
import { TEXTS, PREVIEW, renderAt } from './emailTextsFixtures';

beforeEach(() => {
  vi.clearAllMocks();
  api.getEmailTexts.mockResolvedValue(TEXTS);
  api.getEmailReadiness.mockResolvedValue({ items: [], soonCount: 0 });
  api.previewEmailDraft.mockResolvedValue(PREVIEW);
  api.getEmailMentions.mockResolvedValue({ mentions: [], confirmationOrder: ['towels', 'babyBed'] });
  api.getOptions.mockResolvedValue([]);
});

test('the bathrobes are named, last when the stored order lacks them, and movable', async () => {
  api.saveConfirmationOrder.mockResolvedValue({ confirmationOrder: ['towels', 'bathrobes', 'babyBed'] });
  renderAt(EmailTextsSettingsPage);
  await screen.findByText('Préparation du séjour');
  fireEvent.click(screen.getByRole('tab', { name: 'Options citées' }));
  expect(await screen.findByText('3. Peignoirs')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Monter Peignoirs' }));
  await waitFor(() => expect(api.saveConfirmationOrder).toHaveBeenCalledWith(['towels', 'bathrobes', 'babyBed']));
});
