/** EmailManualSendDialog — opens on the template the server names `isDefault` (specs/emails/email-automation.md rule 23). */
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../services/emailsApi', () => ({ __esModule: true, emailsApi: { getEmailTemplates: vi.fn(), previewEmail: vi.fn(), sendEmail: vi.fn() } }));

import { emailsApi } from '../../services/emailsApi';
import EmailManualSendDialog from '../EmailManualSendDialog';

test('the template named by the server is previewed, not the first of the list', async () => {
  emailsApi.getEmailTemplates.mockResolvedValue([
    { id: 1, name: 'Devis', enabled: 1 },
    { id: 2, name: 'Confirmation', enabled: 1, isDefault: true },
  ]);
  emailsApi.previewEmail.mockImplementation(async ({ templateId }) => ({ to: 'a@b.fr', subject: `Sujet ${templateId}`, body: 'C', missingVariables: [] }));
  render(<EmailManualSendDialog open reservationId={5} onClose={() => {}} />);
  await screen.findByDisplayValue('Sujet 2');
  expect(emailsApi.getEmailTemplates).toHaveBeenCalledWith('stay-picker', 5);
});
