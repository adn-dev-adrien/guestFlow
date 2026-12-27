// specs/settings/settings-rationalization.md rule 41 — the server's refusal of the company phone shows under its field.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false }));

import SettingsCompanySection from '../SettingsCompanySection';

test('a refused phone shows its message under the Téléphone field', () => {
  render(<SettingsCompanySection values={{ phone: 'abc' }} onChange={() => {}} errors={{ companyPhone: 'Numéro de téléphone invalide.' }} />);
  expect(screen.getByText('Numéro de téléphone invalide.')).toBeInTheDocument();
  expect(screen.getByLabelText('Téléphone')).toHaveAttribute('aria-invalid', 'true');
});
