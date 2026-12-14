// specs/resources/resource-hourly-scheduling.md rule 20(a) — the 422 on `minimumUsageMinutes` is written under « Horaires »
// and flags that tab, never pinned to « Prix » without a message.
import React from 'react';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter } from 'react-router';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
import { catalogueApi } from '../../../services/catalogueApi';
import ResourceEditorPanel from '../ResourceEditorPanel';

const slots = vi.hoisted(() => ({ list: [] }));
vi.mock('../../../plugins/sdk/useSlot', () => ({ useSlot: (name) => (name === 'resources.fields' ? slots.list : []) }));
vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getResource: vi.fn(), createResource: vi.fn(), updateResource: vi.fn() } }));
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const Inline = () => <span>Bloc horaire</span>;
const MESSAGE = 'Multiple de la durée minimale d’un créneau';

test('a 422 on the minimum usage time shows its message under « Horaires » and not on « Prix »', async () => {
  slots.list = [{ key: 'hourly', pluginId: 'demo', appliesTo: () => true, Component: Inline }];
  catalogueApi.getResource.mockResolvedValue({ id: 4, name: 'Bain', priceType: 'per_stay', basePrice: 15, quantity: 1, propertyIds: [1], propertyPricing: {} });
  const err = Object.assign(new Error('invalid'), { status: 422, details: [{ field: 'minimumUsageMinutes', message: MESSAGE }] });
  catalogueApi.updateResource.mockRejectedValue(err);
  const user = userEvent.setup();
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter>
        <DialogProvider>
          <ResourceEditorPanel open resourceId={4} properties={[{ id: 1, name: 'Granja' }]} onClose={vi.fn()} onSaved={vi.fn()} />
        </DialogProvider>
      </MemoryRouter>
    </ThemeProvider>,
  );
  await screen.findByText('Bloc horaire');
  const name = screen.getByDisplayValue('Bain');
  await user.type(name, 'x');
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
  const hours = screen.getByText('Bloc horaire').closest('section, div[id]');
  expect(hours).toContainElement(screen.getByText(MESSAGE));
  const nav = within(screen.getByRole('navigation', { name: 'Sections' }));
  await waitFor(() => expect(nav.getByRole('button', { name: /Horaires/ }).outerHTML).toMatch(/error|Mui-error|data-error/i));
  expect(nav.getByRole('button', { name: /Prix/ }).outerHTML).not.toMatch(/error|data-error/i);
});
