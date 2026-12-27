// specs/emails/outside-stay-email-log.md rules 6, 9-11 — an e-mail of no stay shows its label and a caption « client · where » (a link to its fiche when it has one), « Renvoyer » asks
// for a confirmation then calls the endpoint and says the answer — a success, or the owner's refusal — and is off, focusable and explained when nobody owns the kind; a stay's row is untouched.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';
import { setViewport, resetViewport } from '../../components/__tests__/viewportFixture';

vi.mock('../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailHistory: vi.fn(),
    getEmailTemplates: vi.fn(),
    previewEmail: vi.fn(),
    sendEmail: vi.fn(),
    resendHistoryEmail: vi.fn(),
  },
}));

import { emailsApi } from '../../services/emailsApi';
import EmailManualSendDialog from '../../components/EmailManualSendDialog';
import EmailHistoryPage from '../EmailHistoryPage';

const api = { ...emailsApi };

const outside = (id, over = {}, block = {}) => ({
  id,
  templateId: 5,
  reservationId: null,
  sentAt: '2026-11-30 13:02:00', // date-literal-ok: a stored stamp the page only shows, compared with no day
  sentAtLabel: '30/11/2026 14:02',
  templateName: 'Confirmation de séance',
  recipientEmail: `marie${id}@example.test`,
  status: 'failed',
  errorLabel: 'Envoi d’email non configuré',
  renderedSubject: 'Votre séance est réservée',
  renderedBody: 'Bonjour',
  outsideStay: {
    kind: 'session-booking', label: 'Confirmation de séance', caption: 'Marie Dupont · Séance du 12/12/2026', ficheUrl: '/passages/7', resendable: true, resendBlockedReason: null, ...block,
  },
  ...over,
});
const stay = {
  id: 90, templateId: 10, reservationId: 42, reservationStartDate: '2027-07-10', sentAt: '2026-11-29 08:00:00', // date-literal-ok: stored stamps the page only shows, compared with no day
  templateName: 'Merci et avis', clientFullName: 'Jane Smith', propertyName: 'La Granja',
  recipientEmail: 'jane@example.test', status: 'sent', channel: 'smtp', renderedSubject: 'Merci', renderedBody: 'B', outsideStay: null,
};

const mount = () => render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
const rowOf = async (email) => {
  const cell = await screen.findByText(email);
  return cell.closest('tr') || cell.closest('[class*=MuiCard]') || cell.parentElement;
};

beforeEach(() => {
  Object.values(api).forEach((m) => m?.mockReset?.());
  api.getEmailTemplates.mockResolvedValue([{ id: 5, name: 'Confirmation de séance', displayName: 'Confirmation de séance' }, { id: 10, name: 'Merci et avis' }]);
  api.getEmailHistory.mockResolvedValue({
    rows: [outside(1), outside(2, {}, { resendable: false, resendBlockedReason: 'Module désactivé — renvoi impossible', ficheUrl: null, caption: 'Claire Roux · Bon n° 2026-014' }), stay],
    total: 3,
  });
});
afterEach(resetViewport);

test('rule 6 — the row names its model and says whose it is and where it leads: the caption is a link to the fiche when there is one, plain text when not', async () => {
  setViewport(1280);
  mount();
  const first = await rowOf('marie1@example.test');
  expect(within(first).getByText('Confirmation de séance')).toBeInTheDocument();
  const link = within(first).getByRole('link', { name: 'Marie Dupont · Séance du 12/12/2026' });
  expect(link).toHaveAttribute('href', '/passages/7');
  const second = await rowOf('marie2@example.test');
  expect(within(second).getByText('Claire Roux · Bon n° 2026-014')).toBeInTheDocument();
  expect(within(second).queryByRole('link')).not.toBeInTheDocument();
  const stayRow = await rowOf('jane@example.test');
  expect(within(stayRow).getByText('Jane Smith · La Granja')).toBeInTheDocument();
});

test('rule 9 — « Renvoyer » asks first, with the model and the address, then sends again and says so', async () => {
  setViewport(1280);
  api.resendHistoryEmail.mockResolvedValue({ sent: true, recipientEmail: 'marie1@example.test' });
  const user = userEvent.setup();
  mount();
  await user.click(within(await rowOf('marie1@example.test')).getByRole('button', { name: 'Renvoyer cet e-mail' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Renvoyer « Confirmation de séance » à marie1@example.test ?')).toBeInTheDocument();
  expect(api.resendHistoryEmail).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole('button', { name: 'Renvoyer' }));
  await waitFor(() => expect(api.resendHistoryEmail).toHaveBeenCalledWith(1));
  expect(await screen.findByText('E-mail renvoyé à marie1@example.test.')).toBeInTheDocument();
  await waitFor(() => expect(api.getEmailHistory.mock.calls.length).toBeGreaterThan(1));
  expect(api.sendEmail).not.toHaveBeenCalled();
});

test('rule 10 — the owner\'s refusal is read as it is, in a toast, and the list is read again', async () => {
  setViewport(1280);
  api.resendHistoryEmail.mockRejectedValue(Object.assign(new Error('Le lien n’est plus ouvert.'), { status: 409, code: 'REFUSED' }));
  const user = userEvent.setup();
  mount();
  await user.click(within(await rowOf('marie1@example.test')).getByRole('button', { name: 'Renvoyer cet e-mail' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Renvoyer' }));
  expect(await screen.findByText('Le lien n’est plus ouvert.')).toBeInTheDocument();
  await waitFor(() => expect(api.getEmailHistory.mock.calls.length).toBeGreaterThan(1));
});

test('rule 11 — with no owner « Renvoyer » is off yet focusable, says why, and opens nothing', async () => {
  setViewport(1280);
  const user = userEvent.setup();
  mount();
  const button = within(await rowOf('marie2@example.test')).getByRole('button', { name: 'Renvoyer cet e-mail' });
  expect(button).toHaveAttribute('aria-disabled', 'true');
  button.focus();
  expect(button).toHaveFocus();
  await user.hover(button);
  expect(await screen.findByText('Module désactivé — renvoi impossible')).toBeInTheDocument();
  await user.click(button);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(api.resendHistoryEmail).not.toHaveBeenCalled();
});

test('a stay\'s row keeps its own « Renvoyer »: the manual-send dialog, not the confirmation', async () => {
  setViewport(1280);
  api.previewEmail.mockResolvedValue({ to: 'jane@example.test', subject: 'Merci', body: 'B', missingVariables: [] });
  const user = userEvent.setup();
  mount();
  await user.click(within(await rowOf('jane@example.test')).getByRole('button', { name: 'Renvoyer cet e-mail' }));
  await waitFor(() => expect(api.previewEmail).toHaveBeenCalled());
  expect(api.resendHistoryEmail).not.toHaveBeenCalled();
});

test('at 390 px the card carries the same caption, and the confirmation is a full-screen dialog', async () => {
  setViewport(390);
  api.resendHistoryEmail.mockResolvedValue({ sent: true, recipientEmail: 'marie1@example.test' });
  const user = userEvent.setup();
  mount();
  expect(await screen.findByText('marie1@example.test')).toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Marie Dupont · Séance du 12/12/2026' })).toHaveAttribute('href', '/passages/7');
  expect(screen.getByText('Claire Roux · Bon n° 2026-014')).toBeInTheDocument();
  await user.click(within(await rowOf('marie1@example.test')).getByRole('button', { name: 'Renvoyer cet e-mail' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.closest('.MuiDialog-root').querySelector('.MuiDialog-paperFullScreen')).not.toBeNull();
});

test('rule 13 — the notice of a failed e-mail opens the history already filtered on `?status=failed`', async () => {
  render(<MemoryRouter initialEntries={['/emails/historique?status=failed']}><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  await screen.findByText('marie1@example.test');
  expect(api.getEmailHistory).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
});

test('rule 13 — an unknown `?status=` value is ignored', async () => {
  render(<MemoryRouter initialEntries={['/emails/historique?status=bogus']}><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  await screen.findByText('marie1@example.test');
  expect(api.getEmailHistory.mock.calls[0][0].status).toBeUndefined();
});

test('rule 24 — the history filter keeps the templates of no stay (the full picker list); the dialogs addressed to a reservation ask the stay picker, which leaves them out', async () => {
  mount();
  await screen.findByText('marie1@example.test');
  expect(api.getEmailTemplates).toHaveBeenCalledWith('picker');
  api.getEmailTemplates.mockClear();
  render(<EmailManualSendDialog open reservationId={5} onClose={() => {}} />);
  await waitFor(() => expect(api.getEmailTemplates).toHaveBeenCalledWith('stay-picker', expect.anything()));
  expect(api.getEmailTemplates).not.toHaveBeenCalledWith('picker');
});
