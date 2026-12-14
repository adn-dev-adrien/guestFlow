// specs/emails/guest-email-texts-made-simple.md rules 54–55 — « Dates plus disponibles » and the operator's
// own emails are sections of the page, the latter after the shipped ones under « Mes modèles ».
import { vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';

vi.mock('../../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getOptions: vi.fn() } }));
vi.mock('../../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailTexts: vi.fn(),
    saveEmailTexts: vi.fn(),
    getEmailReadiness: vi.fn(),
    previewEmailDraft: vi.fn(),
    getEmailMentions: vi.fn(),
    getEmailTemplate: vi.fn(),
    getEmailTemplateVariables: vi.fn(),
    describeTemplateWhen: vi.fn(),
  },
}));
vi.mock('../../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  return { __esModule: true, useToast: () => stableToast, useAppDialogs: () => ({ confirm: vi.fn(), alert: vi.fn() }) };
});

import { emailsApi } from '../../../services/emailsApi';
import EmailTextsSettingsPage from '../EmailTextsSettingsPage';
import { TEXTS, PREVIEW, renderAt } from './emailTextsFixtures';

const chips = { variables: [], conditions: [] };
const DATES = { id: 'dates-taken', title: 'Dates plus disponibles', when: 'Envoyé quand les dates sont prises', templates: [{ id: 5, stableKey: 'dates_unavailable_notice', name: 'Dates plus disponibles' }], items: [
  { key: 'subject:dates_unavailable_notice', kind: 'subject', label: 'Objet', fr: 'Ces dates ne sont plus libres', en: '', chips },
] };
const OWN = { id: 'template-8', title: 'Bienvenue', when: 'Envoyé le jour de l’arrivée', custom: true, templates: [{ id: 8, stableKey: null, name: 'Bienvenue' }], items: [
  { key: 'subject:#8', kind: 'subject', label: 'Objet', fr: 'Bienvenue chez nous', en: '', chips },
] };

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTexts.mockResolvedValue({ ...TEXTS, sections: [...TEXTS.sections, DATES, OWN] });
  emailsApi.getEmailReadiness.mockResolvedValue({ items: [], soonCount: 0 });
  emailsApi.previewEmailDraft.mockResolvedValue(PREVIEW);
  emailsApi.getEmailTemplate.mockResolvedValue({ id: 8, name: 'Bienvenue', displayName: 'Bienvenue', subject: 'S', body: 'B', when: { editable: true, days: 0, direction: 'same', anchorLabel: 'l’arrivée' } });
  emailsApi.getEmailTemplateVariables.mockResolvedValue(chips);
});

test('rule 55: the operator’s own emails come under one « Mes modèles » heading, after the shipped ones', async () => {
  renderAt(EmailTextsSettingsPage, '/settings/emails/textes#template-8');
  expect(await screen.findByRole('heading', { name: 'Mes modèles' })).toBeInTheDocument();
  expect(screen.getAllByRole('heading', { name: 'Mes modèles' })).toHaveLength(1);
  expect(await screen.findByText('Bienvenue chez nous')).toBeInTheDocument();
  expect(screen.getByText('Envoyé le jour de l’arrivée')).toBeInTheDocument();
});

test('rule 54: « Dates plus disponibles » opens from its own hash', async () => {
  renderAt(EmailTextsSettingsPage, '/settings/emails/textes#dates-taken');
  expect(await screen.findByText('Ces dates ne sont plus libres')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Mes modèles' })).not.toBeNull();
});

test('rule 55: « Modifier le modèle complet » opens the one editor on the template of the section', async () => {
  renderAt(EmailTextsSettingsPage, '/settings/emails/textes#template-8');
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier le modèle complet' }));
  expect(await screen.findByLabelText(/Nom du modèle/)).toHaveValue('Bienvenue');
  expect(emailsApi.getEmailTemplate).toHaveBeenCalledWith(8);
});
