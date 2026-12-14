// specs/emails/guest-email-texts-made-simple.md rule 44 (loop 2 round 2, emails-c3) — the row's button is named by what the row shows: the name, the « personnalisé » chip, the mode badge and the
// « Quand » are read out, so two rows never sound alike to a screen reader.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailTemplates: vi.fn(),
    getEmailTemplatesTimeline: vi.fn(),
    getEmailTemplate: vi.fn(),
    describeTemplateWhen: vi.fn(),
    getEmailTemplateVariables: vi.fn(),
    getPendingEmails: vi.fn(),
    createEmailTemplate: vi.fn(),
    updateEmailTemplate: vi.fn(),
    deleteEmailTemplate: vi.fn(),
  },
}));
vi.mock('../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  const stableDialogs = { confirm: vi.fn(), alert: vi.fn() };
  return { __esModule: true, useAppDialogs: () => stableDialogs, useToast: () => stableToast };
});

import { emailsApi } from '../../services/emailsApi';
import EmailTemplatesPage from '../EmailTemplatesPage';

const WHEN = { editable: false, label: '7 jours avant l’arrivée', sentence: 'Envoyé 7 jours avant l’arrivée' };
const SHIPPED = { id: 5, stableKey: 'arrival_reminder_7d', textsSection: 'j7', shipped: true, displayName: 'Préparation du séjour', name: 'J-7', when: WHEN, sendMode: 'auto', enabled: 1, hasEnglish: false };
const OWN = { id: 8, stableKey: null, textsSection: 'template-8', shipped: false, displayName: 'Préparation du séjour', name: 'Préparation du séjour', when: WHEN, sendMode: 'manual', enabled: 1, hasEnglish: true };

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplatesTimeline.mockResolvedValue({ groups: [{ id: 'before', label: 'Avant l’arrivée', templates: [SHIPPED, OWN] }] });
  emailsApi.getPendingEmails.mockResolvedValue([]);
});

test('rule 44: the row button reads its name, its badges and its moment — two rows of the same name are told apart', async () => {
  render(<MemoryRouter initialEntries={['/emails']}><EmailTemplatesPage /></MemoryRouter>);
  const rows = await screen.findAllByRole('button', { name: /^Modifier les textes : Préparation du séjour/ });
  expect(rows).toHaveLength(2);
  const names = rows.map((row) => row.getAttribute('aria-labelledby') && row.textContent);
  expect(names[0]).toMatch(/Auto/);
  expect(names[0]).toMatch(/EN manquant/);
  expect(names[1]).toMatch(/personnalisé/);
  expect(screen.getByRole('button', { name: /Modifier les textes : Préparation du séjour.*personnalisé/ })).toBe(rows[1]);
  expect(screen.getByRole('button', { name: /Modifier les textes : Préparation du séjour.*EN manquant/ })).toBe(rows[0]);
});
