// specs/hosting/public-demo-mode.md rule 21 — the permanent band of a demo, and nothing anywhere else.
import React from 'react';
import { vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getAuthOptions: vi.fn() } }));

import { settingsApi } from '../../services/settingsApi';
import DemoBanner from '../DemoBanner';

const TEXT = 'Démo : données fictives, remises à zéro chaque nuit.';

test('a demo shows the band, without a way to dismiss it', async () => {
  settingsApi.getAuthOptions.mockResolvedValue({ demo: true });
  render(<DemoBanner />);
  expect(await screen.findByText(TEXT)).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

test('any other instance shows nothing', async () => {
  const answer = Promise.resolve({ forgotPassword: true });
  settingsApi.getAuthOptions.mockReturnValue(answer);
  const { container } = render(<DemoBanner />);
  await act(() => answer);
  expect(container).toBeEmptyDOMElement();
});
