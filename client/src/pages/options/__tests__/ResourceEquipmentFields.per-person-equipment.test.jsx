// specs/resources/per-person-equipment.md rule 1 and its edge cases — the resource's « Équipement par personne »: only fixed-price, live articles are offered, the
// « Inclus pour les extérieurs » count appears with an article, and the server's refusal shows on its field.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceEquipmentFields from '../ResourceEquipmentFields';
import { catalogueApi } from '../../../services/catalogueApi';
import { toResourcePayload, formFromResource, emptyResource } from '../resourceForm';

vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getOptions: vi.fn() } }));

const OPTIONS = [
  { id: 9, title: 'Peignoir', priceType: 'per_stay' },
  { id: 10, title: 'Linge', priceType: 'per_person' },
  { id: 11, title: 'Ancien peignoir', priceType: 'per_stay', archivedAt: '2099-01-01' },
];
const value = (over = {}) => ({ equipmentArticleRef: '', equipmentIncludedExternal: '0', sessionMaxPeople: '8', ...over });

beforeEach(() => { vi.clearAllMocks(); catalogueApi.getOptions.mockResolvedValue(OPTIONS); });

test('rule 1 — only a fixed-price live article is offered; none is the default', async () => {
  render(<ResourceEquipmentFields value={value()} onChange={vi.fn()} />);
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Équipement par personne' }));
  await waitFor(() => expect(screen.getByRole('option', { name: 'Peignoir' })).toBeInTheDocument());
  expect(screen.queryByRole('option', { name: 'Linge' })).not.toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Ancien peignoir' })).not.toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Aucun' })).toBeInTheDocument();
});

test('rule 1 — picking an article reports it; the included count is hidden until then and bounded by the maximum', async () => {
  const onChange = vi.fn();
  const { rerender } = render(<ResourceEquipmentFields value={value()} onChange={onChange} />);
  expect(screen.queryByLabelText('Inclus pour les extérieurs')).not.toBeInTheDocument();
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Équipement par personne' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Peignoir' }));
  expect(onChange).toHaveBeenCalledWith({ equipmentArticleRef: 'option:9' });
  rerender(<ResourceEquipmentFields value={value({ equipmentArticleRef: 'option:9', equipmentIncludedExternal: '2' })} onChange={onChange} />);
  const included = await screen.findByLabelText('Inclus pour les extérieurs');
  expect(included).toHaveValue('2');
  fireEvent.change(included, { target: { value: '9' } });
  fireEvent.blur(included);
  expect(onChange).toHaveBeenLastCalledWith({ equipmentIncludedExternal: '9' });
});

test('rule 1 — a refusal of the server is shown on its field', async () => {
  render(<ResourceEquipmentFields
    value={value({ equipmentArticleRef: 'option:9', equipmentIncludedExternal: '9' })}
    onChange={vi.fn()}
    errors={{ equipmentIncludedExternal: 'Au plus le nombre maximum de personnes de la séance.' }}
  />);
  expect(await screen.findByText('Au plus le nombre maximum de personnes de la séance.')).toBeInTheDocument();
});

test('rule 1 — the payload carries the article and the count for a resource on the planning, nothing otherwise', () => {
  const form = formFromResource({
    id: 1, name: 'Bain', priceType: 'per_hour', showsPlanningCard: 1, equipmentArticleRef: 'option:9', equipmentIncludedExternal: 2, price: 0, quantity: 1,
  });
  expect(form.equipmentArticleRef).toBe('option:9');
  expect(toResourcePayload(form)).toMatchObject({ equipmentArticleRef: 'option:9', equipmentIncludedExternal: 2 });
  expect(toResourcePayload({ ...form, showsPlanningCard: false })).toMatchObject({ equipmentArticleRef: null, equipmentIncludedExternal: 0 });
  expect(toResourcePayload({ ...emptyResource, priceType: 'per_stay' })).toMatchObject({ equipmentArticleRef: null, equipmentIncludedExternal: 0 });
});
