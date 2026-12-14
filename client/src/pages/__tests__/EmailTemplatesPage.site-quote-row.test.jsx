// specs/emails/site-quote-email.md rule 8 — the queued quote of a website request is a devis: its client name opens the devis fiche, not /reservations/:id.
import { vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const navigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigate }));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailTemplates: vi.fn(),
    getEmailTemplatesTimeline: vi.fn(),
    getEmailTemplate: vi.fn(),
    describeTemplateWhen: vi.fn(),
    getEmailTemplateVariables: vi.fn(),
    getPendingEmails: vi.fn(),
    previewEmail: vi.fn(),
    sendEmail: vi.fn(),
  },
}));
vi.mock('../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  const stableDialogs = { confirm: vi.fn(), alert: vi.fn() };
  return { __esModule: true, useAppDialogs: () => stableDialogs, useToast: () => stableToast };
});

import { emailsApi } from '../../services/emailsApi';
import EmailTemplatesPage from '../EmailTemplatesPage';

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplatesTimeline.mockResolvedValue({ groups: [] });
  emailsApi.getEmailTemplates.mockResolvedValue([]);
  emailsApi.getEmailTemplateVariables.mockResolvedValue({ variables: [], conditions: [] });
  emailsApi.getPendingEmails.mockResolvedValue([
    // date-literal-ok: display-only start dates, nothing compares them with today
    { templateId: 20, templateName: 'Devis du site', reservationId: 77, kind: 'devis', startDate: '2027-05-10', clientId: 3, clientFullName: 'Alex Devis', clientEmail: 'a@example.fr', propertyName: 'Gîte', occurrenceKey: '' },
    { templateId: 1, templateName: 'Préparation', reservationId: 501, kind: 'reservation', startDate: '2027-05-12', clientId: 4, clientFullName: 'Bea Séjour', clientEmail: 'b@example.fr', propertyName: 'Gîte', occurrenceKey: '' }, // date-literal-ok: display-only
  ]);
});

test('a devis row opens the devis fiche, a reservation row its reservation', async () => {
  render(<MemoryRouter><EmailTemplatesPage /></MemoryRouter>);
  fireEvent.click(await screen.findByText('Alex Devis'));
  expect(navigate).toHaveBeenLastCalledWith('/reservations/new?mode=devis&devisId=77');
  fireEvent.click(screen.getByText('Bea Séjour'));
  expect(navigate).toHaveBeenLastCalledWith('/reservations/501');
});
