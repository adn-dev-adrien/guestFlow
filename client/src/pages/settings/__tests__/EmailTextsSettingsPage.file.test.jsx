// specs/emails/guest-email-texts-made-simple.md rules 16–20 — one file out, one file in with its summary
// before anything is saved (a refused row shown with its line), and the translator offered only when
// the platform has a key.
import { vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailTexts: vi.fn(),
    saveEmailTexts: vi.fn(),
    getEmailReadiness: vi.fn(),
    previewEmailDraft: vi.fn(),
    downloadEmailTexts: vi.fn(),
    importEmailTexts: vi.fn(),
    translateEmailTexts: vi.fn(),
  },
}));
vi.mock('../../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  return { __esModule: true, useToast: () => stableToast };
});

import { emailsApi } from '../../../services/emailsApi';
import EmailTextsSettingsPage from '../EmailTextsSettingsPage';
import { TEXTS, PREVIEW, renderAt } from './emailTextsFixtures';

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTexts.mockResolvedValue(TEXTS);
  emailsApi.getEmailReadiness.mockResolvedValue({ items: [], soonCount: 0 });
  emailsApi.previewEmailDraft.mockResolvedValue(PREVIEW);
});

const fileOf = (text) => ({ name: 'textes.csv', arrayBuffer: () => Promise.resolve(new TextEncoder().encode(text).buffer) });

test('rule 16: « Exporter les textes » downloads the file', async () => {
  emailsApi.downloadEmailTexts.mockResolvedValue('textes-emails.csv');
  renderAt(EmailTextsSettingsPage);
  await screen.findByText('Préparation du séjour');
  fireEvent.click(screen.getByRole('button', { name: 'Exporter les textes' }));
  expect(emailsApi.downloadEmailTexts).toHaveBeenCalled();
});

test('rule 17: the summary first, a refused row with its line; the confirmation writes', async () => {
  emailsApi.importEmailTexts.mockResolvedValueOnce({
    changed: [{ line: 3, key: 'text:house', description: 'Dans le logement', fr: 'Café et thé.', frShown: 'Café et thé.', enShown: 'Coffee and tea.' }],
    refused: [{ line: 4, key: 'text:beds.made', message: 'Variable inconnue : {{prenon}}' }],
    unchanged: 40, applied: false,
  });
  emailsApi.importEmailTexts.mockResolvedValueOnce({ applied: true });
  renderAt(EmailTextsSettingsPage);
  await screen.findByText('Préparation du séjour');
  fireEvent.change(screen.getByTestId('email-texts-file'), { target: { files: [fileOf('csv')] } });
  expect(await screen.findByText('1 texte modifié, 1 refusé')).toBeInTheDocument();
  expect(screen.getByText('Variable inconnue : {{prenon}}')).toBeInTheDocument();
  // Both languages of a changed row (rule 17, 2026-10-17).
  expect(screen.getByText('Café et thé.')).toBeInTheDocument();
  expect(screen.getByText('Coffee and tea.')).toBeInTheDocument();
  expect(screen.getByText('4')).toBeInTheDocument();
  expect(emailsApi.importEmailTexts).toHaveBeenCalledWith('csv');
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer 1' }));
  await waitFor(() => expect(emailsApi.importEmailTexts).toHaveBeenLastCalledWith('csv', { confirm: true }));
});

test('rule 20: no platform key, no translate button; with it, the button translates', async () => {
  const { unmount } = renderAt(EmailTextsSettingsPage);
  await screen.findByText('Préparation du séjour');
  expect(screen.queryByRole('button', { name: 'Traduire les textes manquants' })).toBeNull();
  unmount();
  emailsApi.getEmailTexts.mockResolvedValue({ ...TEXTS, canTranslate: true });
  emailsApi.translateEmailTexts.mockResolvedValue({ translated: 3 });
  renderAt(EmailTextsSettingsPage);
  fireEvent.click(await screen.findByRole('button', { name: 'Traduire les textes manquants' }));
  await waitFor(() => expect(emailsApi.translateEmailTexts).toHaveBeenCalled());
});

test('rule 19: a translated text says « à relire » until confirmed', async () => {
  const sections = TEXTS.sections.map((s) => ({ ...s, items: s.items.map((i) => (i.key === 'text:house' ? { ...i, en: 'Coffee on us.', autoTranslated: true } : i)) }));
  emailsApi.getEmailTexts.mockResolvedValue({ ...TEXTS, sections });
  renderAt(EmailTextsSettingsPage);
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier Dans le logement' }));
  expect(await screen.findByText('Traduit automatiquement, à relire')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Relu' })).toBeInTheDocument();
});
