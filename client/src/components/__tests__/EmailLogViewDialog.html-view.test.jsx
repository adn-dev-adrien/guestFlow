// EmailLogViewDialog — the history shows the e-mail as the guest read it (HTML rebuilt by the server from the stored text),
// with « Texte brut » for the stored text; when the HTML cannot be had, the stored text shows as before.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import { emailsApi } from '../../services/emailsApi';
import EmailLogViewDialog from '../EmailLogViewDialog';

vi.mock('../../services/emailsApi', () => ({ emailsApi: { getHistoryEmailHtml: vi.fn() } }));

const ROW = {
  id: 42,
  templateName: 'Confirmation de séance',
  recipientEmail: 'lina@example.test',
  renderedSubject: 'Votre bain nordique du samedi 12 décembre',
  renderedBody: 'Bonjour Lina,\n\nÀ très bientôt.',
  status: 'sent',
};

beforeEach(() => { emailsApi.getHistoryEmailHtml.mockReset(); });

test('opens on the formatted e-mail, and « Texte brut » shows the stored text', async () => {
  emailsApi.getHistoryEmailHtml.mockResolvedValue({ html: '<p>Bonjour Lina,</p>' });
  render(<EmailLogViewDialog open row={ROW} onClose={() => {}} />);
  const frame = await screen.findByTitle('E-mail : Votre bain nordique du samedi 12 décembre');
  expect(emailsApi.getHistoryEmailHtml).toHaveBeenCalledWith(42);
  expect(frame.getAttribute('srcdoc')).toContain('<p>Bonjour Lina,</p>');
  expect(frame.getAttribute('sandbox')).toBe('');
  expect(screen.queryByText(/À très bientôt\./)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Texte brut' }));
  expect(screen.getByText(/À très bientôt\./)).toBeInTheDocument();
  expect(screen.queryByTitle(/^Email :/)).toBeNull();
});

test('without the HTML, the stored text shows and no switch is offered', async () => {
  emailsApi.getHistoryEmailHtml.mockRejectedValue(new Error('500'));
  render(<EmailLogViewDialog open row={ROW} onClose={() => {}} />);
  await waitFor(() => expect(emailsApi.getHistoryEmailHtml).toHaveBeenCalled());
  expect(screen.getByText(/À très bientôt\./)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Texte brut' })).toBeNull();
});
