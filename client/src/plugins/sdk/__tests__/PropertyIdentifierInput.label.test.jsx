// specs/plugins/plugins-list-detail.md rule 16 — every identifier field of the property sheet shows its label above the box, empty or not
// (the label never sits inside the box like a placeholder).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

const request = vi.fn();
vi.mock('../coreApi', () => ({ api: { pluginRequest: (...args) => request(...args) } }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showSuccess: vi.fn() }) }));

import PropertyIdentifierInput from '../PropertyIdentifierInput';
import GoogleField from '../../google-vacation-rentals/PropertyIdentifierField';

const shrunk = (name) => screen.getByText(name, { selector: 'label' }).getAttribute('data-shrink');

test('an empty field without placeholder keeps its label shrunk', async () => {
  request.mockResolvedValue({ value: '' });
  render(<PropertyIdentifierInput propertyId={7} base="/gdf-intake" label="N° de gîte" />);
  await screen.findByLabelText('N° de gîte');
  expect(shrunk('N° de gîte')).toBe('true');
});

test('the two Google fields keep their labels shrunk while empty', async () => {
  request.mockResolvedValue({ value: { hotelCode: '', slug: '' } });
  render(<GoogleField propertyId={7} />);
  await screen.findByLabelText('Code Google');
  expect(shrunk('Code Google')).toBe('true');
  expect(shrunk('Page du site (Google)')).toBe('true');
});
