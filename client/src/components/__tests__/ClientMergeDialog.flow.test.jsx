// specs/clients/client-purchases-and-merge.md rules 9-10, 16 — the merge dialog: pick the other record, read the server's preview (what moves, what is taken, what is left behind), confirm with the preview's
// version; a refusal (« Passage », a record changed) is shown in the dialog and keeps it open; a success hands the kept client back.
import React from 'react';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import ClientMergeDialog from '../ClientMergeDialog';

vi.mock('../../services/clientsApi', () => ({
  __esModule: true, clientsApi: { getClientPicker: vi.fn(), previewClientMerge: vi.fn(), mergeClient: vi.fn() },
}));
const { clientsApi } = await import('../../services/clientsApi');

const OPTIONS = [
  { id: 162, firstName: 'Charlotte', lastName: 'Kieiffer', groupLabel: 'Clients', detail: 'c.kieiffer@exemple.fr', searchText: 'charlotte kieiffer' },
  { id: 169, firstName: 'Charlotte', lastName: 'Kieffer', groupLabel: 'Clients', detail: 'charlotte@exemple.fr', searchText: 'charlotte kieffer' },
  { id: 1, firstName: '', lastName: 'Passage', groupLabel: 'Clients', detail: '', searchText: 'passage' },
];
const PREVIEW = {
  from: { id: 169, name: 'Charlotte Kieffer' },
  moves: [{ label: 'Bain', count: 3 }, { label: 'Boutique', count: 1 }],
  fieldsTaken: [{ label: 'Téléphone', value: '06 12 34 56 78' }],
  fieldsDropped: [{ label: 'E-mail', value: 'charlotte@exemple.fr' }],
  version: 'v1',
};

function show() {
  const props = { onClose: vi.fn(), onMerged: vi.fn() };
  render(<ThemeProvider theme={theme}><ClientMergeDialog open clientId={162} clientName="Charlotte Kieiffer" {...props} /></ThemeProvider>);
  return props;
}
async function pick(user, name) {
  await user.click(await screen.findByLabelText('Client à fusionner'));
  await user.click(await screen.findByText(name));
}

beforeEach(() => {
  vi.clearAllMocks();
  clientsApi.getClientPicker.mockResolvedValue({ options: OPTIONS });
  clientsApi.previewClientMerge.mockResolvedValue(PREVIEW);
});

test('rule 9 — the record open is not offered; « Fusionner » stays disabled until a preview is read', async () => {
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByLabelText('Client à fusionner'));
  expect(await screen.findByText('Charlotte Kieffer')).toBeInTheDocument();
  expect(screen.queryByText('Charlotte Kieiffer')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Fusionner' })).toBeDisabled();
});

test('rule 10 — picking reads the server\'s preview: what disappears, what moves, what is taken, what is left behind', async () => {
  const user = userEvent.setup();
  show();
  await pick(user, 'Charlotte Kieffer');
  expect(clientsApi.previewClientMerge).toHaveBeenCalledWith(162, 169);
  const dialog = screen.getByRole('dialog');
  expect(await within(dialog).findByText(/sera versée dans/)).toHaveTextContent('La fiche Charlotte Kieffer sera versée dans Charlotte Kieiffer, puis disparaîtra');
  expect(within(dialog).getByText('Bain')).toBeInTheDocument();
  expect(within(dialog).getByText('Téléphone')).toBeInTheDocument();
  expect(within(dialog).getByText('06 12 34 56 78')).toBeInTheDocument();
  expect(within(dialog).getByText('charlotte@exemple.fr')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Fusionner' })).toBeEnabled();
});

test('rule 16 — a refusal of the preview is shown on the dialog and nothing can be confirmed', async () => {
  const user = userEvent.setup();
  clientsApi.previewClientMerge.mockRejectedValue(new Error('Le client « Passage » regroupe les ventes sans nom : il ne peut pas être fusionné.'));
  show();
  await pick(user, 'Passage');
  expect(await screen.findByRole('alert')).toHaveTextContent('Passage');
  expect(screen.getByRole('button', { name: 'Fusionner' })).toBeDisabled();
});

test('rules 14, 16 — confirming sends the picked record and the preview\'s version, then hands the kept client back', async () => {
  const user = userEvent.setup();
  clientsApi.mergeClient.mockResolvedValue({ id: 162, firstName: 'Charlotte', lastName: 'Kieiffer' });
  const { onMerged } = show();
  await pick(user, 'Charlotte Kieffer');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Fusionner' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Fusionner' }));
  expect(clientsApi.mergeClient).toHaveBeenCalledWith(162, { fromId: 169, version: 'v1' });
  await waitFor(() => expect(onMerged).toHaveBeenCalledWith({ id: 162, firstName: 'Charlotte', lastName: 'Kieiffer' }));
});

test('rule 16 — a record changed since the preview: the refusal stays on the dialog, the dialog stays open, the preview is to be read again', async () => {
  const user = userEvent.setup();
  clientsApi.mergeClient.mockRejectedValue(new Error("La fiche a changé, relancez l'aperçu."));
  const { onMerged, onClose } = show();
  await pick(user, 'Charlotte Kieffer');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Fusionner' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Fusionner' }));
  expect(await screen.findByRole('alert')).toHaveTextContent("La fiche a changé, relancez l'aperçu.");
  expect(onMerged).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Fusionner' })).toBeDisabled();
});

test('rule 10 — a preview that lists rows nobody can move warns on the dialog and keeps « Fusionner » disabled', async () => {
  const user = userEvent.setup();
  clientsApi.previewClientMerge.mockResolvedValue({ ...PREVIEW, blocked: ['forgotten_rows.clientId'] });
  show();
  await pick(user, 'Charlotte Kieffer');
  expect(await screen.findByText(/La fusion est impossible/)).toHaveTextContent('forgotten_rows.clientId');
  expect(screen.getByRole('button', { name: 'Fusionner' })).toBeDisabled();
});
