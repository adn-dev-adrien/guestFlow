// specs/hosting/public-demo-mode.md rule 4 — in a demo the history says « Simulé », whatever the server named the send.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/emailsApi', () => ({
  __esModule: true, emailsApi: { getEmailHistory: vi.fn(), getEmailTemplates: vi.fn() },
}));

import { emailsApi } from '../../services/emailsApi';
import EmailHistoryPage from '../EmailHistoryPage';

test('a simulated send is labelled « Simulé », not « Envoyé »', async () => {
  emailsApi.getEmailTemplates.mockResolvedValue([]);
  emailsApi.getEmailHistory.mockResolvedValue({
    rows: [{
      id: 1, templateId: 5, reservationId: 42, sentAt: '2026-11-29 08:00:00', // date-literal-ok: a stored stamp the page only shows
      templateName: 'Merci et avis', clientFullName: 'Jane Smith', propertyName: 'Gîte', recipientEmail: 'jane@example.com',
      status: 'sent', channel: 'simulated', statusLabel: 'Envoyé (avis)', renderedSubject: 'Merci', renderedBody: 'B',
    }],
    total: 1,
  });
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  expect(await screen.findByText('Simulé')).toBeInTheDocument();
  expect(screen.queryByText(/Envoyé/)).toBeNull();
});
