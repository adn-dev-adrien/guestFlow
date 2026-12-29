// specs/plugins/meetch-cancellation-insurance.md rule 37 — the card names the product as Meetch returns it, and neither
// the card nor the manifest promises the « sans justificatif » formula, reserved to Gîtes de France.
import React from 'react';
import { render, screen } from '@testing-library/react';

vi.mock('../../../services/pluginsApi', () => ({ pluginsApi: { getMeetchSettings: vi.fn() } }));

import { pluginsApi } from '../../../services/pluginsApi';
import DialogProvider from '../../../components/DialogProvider';
import SettingsMeetchSection from '../SettingsMeetchSection';
import { CONFIGURED_SETTINGS } from './meetchFixtures';
import manifest from '../../../../../server/src/plugins/meetch/manifest.json';

const RESERVED = /premium|sans justifi/i;

test('rule 37: the product keeps its Meetch name, no text of ours says « Premium » nor « sans justificatif »', async () => {
  pluginsApi.getMeetchSettings.mockResolvedValue({ ...CONFIGURED_SETTINGS, productLabel: 'Meetch 5,5' });
  render(<DialogProvider><SettingsMeetchSection /></DialogProvider>);
  expect(await screen.findByText('Meetch 5,5')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(RESERVED);
  expect([manifest.name, manifest.description, ...manifest.surfaces].join(' ')).not.toMatch(RESERVED);
});
