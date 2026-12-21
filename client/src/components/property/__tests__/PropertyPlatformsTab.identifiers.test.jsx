// specs/plugins/plugins-list-detail.md rule 16 — « Identifiants des plateformes » is drawn only when a plugin contributes to
// the slot `property.platforms`.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

let FIELDS = [];
vi.mock('../../../plugins/sdk/useSlot', () => ({ useSlot: () => FIELDS }));
vi.mock('../../../plugins/sdk/Slot', () => ({ default: ({ name }) => <p>{`slot ${name}`}</p> }));
vi.mock('../../IcalExportCard', () => ({ default: () => null }));
vi.mock('../../DialogProvider', () => ({ __esModule: true, useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }));
vi.mock('../../../services/calendarApi', () => ({ calendarApi: { getPlatformSettings: vi.fn(() => Promise.resolve({ platforms: [] })), setPlatformColor: vi.fn() } }));
vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getPropertyPlatforms: vi.fn(() => Promise.resolve({ platforms: [] })) } }));

import PropertyPlatformsTab from '../PropertyPlatformsTab';

const draw = () => render(<MemoryRouter><PropertyPlatformsTab propertyId={1} propertyName="Gîte" canManage /></MemoryRouter>);

test('no contributing plugin: no block', async () => {
  FIELDS = [];
  draw();
  expect(screen.queryByText('Identifiants des plateformes')).toBeNull();
});

test('a contributing plugin draws the block with the slot', async () => {
  FIELDS = [{ pluginId: 'booking-intake', key: 'property-identifier', order: 10 }];
  draw();
  expect(await screen.findByText('Identifiants des plateformes')).toBeInTheDocument();
  expect(screen.getByText('slot property.platforms')).toBeInTheDocument();
});
