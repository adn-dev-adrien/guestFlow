// specs/emails/guest-email-texts-made-simple.md rule 56 — the one email editor — and
// specs/tech/inte-performance.md rule 11 (the list carries no body: the editor reads it when it opens).
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailTemplate: vi.fn(),
    describeTemplateWhen: vi.fn(),
    getEmailTemplateVariables: vi.fn(),
    createEmailTemplate: vi.fn(),
    updateEmailTemplate: vi.fn(),
  },
}));
vi.mock('../DialogProvider', () => {
  const stableDialogs = { confirm: vi.fn(), alert: vi.fn() };
  return { __esModule: true, useAppDialogs: () => stableDialogs };
});

import { emailsApi } from '../../services/emailsApi';
import { useAppDialogs } from '../DialogProvider';
import EmailTemplateDialog from '../EmailTemplateDialog';

const OWN = {
  id: 2, stableKey: null, textsSection: 'template-2', shipped: false, name: 'Promo', displayName: 'Promo', subject: 'Sujet', subjectEn: '',
  body: 'Corps lu', bodyEn: 'Body read', dayOffset: -2, sendMode: 'manual', enabled: 1,
  when: { editable: true, label: '2 jours avant l’arrivée', sentence: 'Envoyé 2 jours avant l’arrivée', days: 2, direction: 'before', anchorLabel: 'l’arrivée' },
};
const SHIPPED = {
  id: 1, stableKey: 'arrival_reminder_1d', textsSection: 'j2', shipped: true, name: 'Séquence — J-2', displayName: 'Accès et arrivée', subject: 'À bientôt',
  body: 'Bonjour', bodyEn: '', dayOffset: -2, sendMode: 'manual', enabled: 1,
  when: { editable: false, label: '2 jours avant l’arrivée', sentence: 'Envoyé 2 jours avant l’arrivée' },
};
const deferred = () => { let resolve; const promise = new Promise((a) => { resolve = a; }); return { promise, resolve }; };

const renderDialog = (props = {}) => render(
  <MemoryRouter><EmailTemplateDialog open templateId={2} onClose={vi.fn()} onSaved={vi.fn()} {...props} /></MemoryRouter>,
);

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplate.mockImplementation(async (id) => [OWN, SHIPPED].find((t) => t.id === id));
  emailsApi.getEmailTemplateVariables.mockResolvedValue({ variables: [], conditions: [] });
  emailsApi.updateEmailTemplate.mockResolvedValue({});
  emailsApi.createEmailTemplate.mockResolvedValue({ id: 9 });
  emailsApi.describeTemplateWhen.mockResolvedValue({ offsetDays: -2, sentence: 'Envoyé 2 jours avant l’arrivée', example: '' });
});

test('rule 11: the template is read when the editor opens, a loading state shows, saving waits for it', async () => {
  const read = deferred();
  emailsApi.getEmailTemplate.mockReturnValue(read.promise);
  renderDialog();
  await waitFor(() => expect(emailsApi.getEmailTemplate).toHaveBeenCalledWith(2));
  expect(await screen.findByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  expect(screen.queryByLabelText(/Corps du message/)).not.toBeInTheDocument();
  read.resolve(OWN);
  expect(await screen.findByDisplayValue('Corps lu')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
});

test('rule 11: a template that cannot be read says so, offers to retry, and cannot be saved', async () => {
  emailsApi.getEmailTemplate.mockRejectedValueOnce(new Error('boom'));
  renderDialog();
  expect(await screen.findByText('Impossible de charger le modèle.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByDisplayValue('Corps lu')).toBeInTheDocument();
});

test('rule 56: the saved payload carries what was read, with what was typed on top, then the dialog closes and says so', async () => {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  renderDialog({ onSaved, onClose });
  fireEvent.change(await screen.findByDisplayValue('Sujet'), { target: { value: 'Sujet retouché' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(emailsApi.updateEmailTemplate).toHaveBeenCalledWith(2, expect.objectContaining({ subject: 'Sujet retouché', body: 'Corps lu', bodyEn: 'Body read' })));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(onClose).toHaveBeenCalled();
});

test('rule 56: the name is typed for an email of the operator’s own only', async () => {
  const { unmount } = renderDialog();
  expect(await screen.findByLabelText(/Nom du modèle/)).toHaveValue('Promo');
  unmount();
  renderDialog({ templateId: 1 });
  await screen.findByDisplayValue('À bientôt');
  expect(screen.queryByLabelText(/Nom du modèle/)).toBeNull();
  expect(screen.getByText('Envoyé 2 jours avant l’arrivée')).toBeInTheDocument();
});

test('rule 56: « Nouveau modèle » creates; the automatic mode is confirmed first (rule 44 bis)', async () => {
  const dialogs = useAppDialogs();
  dialogs.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  renderDialog({ templateId: null });
  fireEvent.change(await screen.findByLabelText(/Nom du modèle/), { target: { value: 'Neuf' } });
  fireEvent.change(screen.getByLabelText(/Sujet/), { target: { value: 'S' } });
  fireEvent.change(screen.getByLabelText(/Corps du message/), { target: { value: 'B' } });
  fireEvent.mouseDown(screen.getAllByRole('combobox').find((c) => /Manuel/.test(c.textContent)));
  fireEvent.click(await screen.findByRole('option', { name: /Automatique/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(dialogs.confirm).toHaveBeenCalledTimes(1));
  expect(emailsApi.createEmailTemplate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(emailsApi.createEmailTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Neuf', sendMode: 'auto' })));
});

test('rule 56: the texts typed so far are handed to the page that previews them, only those that changed', async () => {
  const onDraftChange = vi.fn();
  renderDialog({ onDraftChange });
  fireEvent.change(await screen.findByDisplayValue('Sujet'), { target: { value: 'Autre sujet' } });
  await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith({ subject: 'Autre sujet' }));
});

test('rule 12: the link to the email’s section is shown, and left out where the dialog sits on that page', async () => {
  const { unmount } = renderDialog();
  expect(await screen.findByRole('link', { name: 'Phrases de cet e-mail : Textes des e-mails' })).toHaveAttribute('href', '/settings/emails/textes#template-2');
  unmount();
  renderDialog({ textsLink: false });
  await screen.findByDisplayValue('Corps lu');
  expect(screen.queryByRole('link', { name: /Textes des e-mails/ })).toBeNull();
});
