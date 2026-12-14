// specs/emails/guest-email-texts-made-simple.md rule 57 — « Retour » leads where the operator came from
// (through the unsaved-changes guard), « Emails » when no origin is known; the origin rides along the
// page's own navigation (property select).
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigate }));
vi.mock('../../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getOptions: vi.fn() } }));
vi.mock('../../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailTexts: vi.fn(),
    saveEmailTexts: vi.fn(),
    getEmailReadiness: vi.fn(),
    previewEmailDraft: vi.fn(),
    getEmailMentions: vi.fn(),
  },
}));
vi.mock('../../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  return { __esModule: true, useToast: () => stableToast };
});

import { emailsApi } from '../../../services/emailsApi';
import EmailTextsSettingsPage from '../EmailTextsSettingsPage';
import { TEXTS, PREVIEW } from './emailTextsFixtures';

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTexts.mockResolvedValue(TEXTS);
  emailsApi.getEmailReadiness.mockResolvedValue({ items: [], soonCount: 0 });
  emailsApi.previewEmailDraft.mockResolvedValue(PREVIEW);
});

const renderFrom = (entry) => render(<MemoryRouter initialEntries={[entry]}><EmailTextsSettingsPage /></MemoryRouter>);

test('rule 57: « Retour » leads to the page the operator came from, its query and hash included', async () => {
  renderFrom({ pathname: '/settings/emails/textes', hash: '#j2', state: { from: '/properties/4?tab=sejour' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Retour' }));
  expect(navigate).toHaveBeenCalledWith('/properties/4?tab=sejour');
});

test('rule 57: with no origin (address typed, new tab), « Retour » leads to Emails', async () => {
  renderFrom('/settings/emails/textes');
  fireEvent.click(await screen.findByRole('button', { name: 'Retour' }));
  expect(navigate).toHaveBeenCalledWith('/emails');
});

test('rule 57: an origin that is not an in-app path is ignored', async () => {
  renderFrom({ pathname: '/settings/emails/textes', state: { from: '//evil.example/x' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Retour' }));
  expect(navigate).toHaveBeenCalledWith('/emails');
});

test('rule 57: with typed texts, « Retour » asks first, then leads to the origin', async () => {
  renderFrom({ pathname: '/settings/emails/textes', hash: '#j2', state: { from: '/emails' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier Dans le logement' }));
  fireEvent.change(await screen.findByDisplayValue('Café offert.'), { target: { value: 'Café et thé.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Retour' }));
  expect(navigate).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Quitter sans enregistrer' }));
  expect(navigate).toHaveBeenCalledWith('/emails');
});

test('rule 57: the page’s own navigation keeps the origin', async () => {
  emailsApi.getEmailTexts.mockResolvedValue({ ...TEXTS, properties: [{ id: 1, name: 'Le Gîte' }, { id: 2, name: 'La Villa' }] });
  renderFrom({ pathname: '/settings/emails/textes', hash: '#j2', state: { from: '/emails' } });
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Logement' }));
  fireEvent.click(await screen.findByRole('option', { name: 'La Villa' }));
  expect(navigate).toHaveBeenCalledWith({ search: '?propertyId=2', hash: '#j2' }, { replace: true, state: { from: '/emails' } });
});
