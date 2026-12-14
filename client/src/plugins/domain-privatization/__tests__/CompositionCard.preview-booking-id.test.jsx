// specs/reservations/multi-property-stays.md rule 36 (rule 7) — the fiche being edited never takes a property from itself: the preview request
// carries the id of the stored stay so the server excludes its own properties and cots from « pris par ».
import React, { useCallback, useState } from 'react';
import { render, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../services/pricingApi', () => ({ pricingApi: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() } }));

import { pricingApi } from '../../../services/pricingApi';
import CompositionCard from '../CompositionCard';
import { resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const PROPERTIES = [{ id: 1, name: 'La Granja', maxGuests: 10 }, { id: 2, name: 'Estiva', maxGuests: 4 }];
const DRAFT = {
  plugin: ID,
  mode: 'multi',
  occupiedAuto: false,
  properties: [
    { propertyId: 1, occupied: true, adults: 2, children: 0, babies: 0 },
    { propertyId: 2, occupied: true, adults: 2, children: 0, babies: 0 },
  ],
  extraBeds: [],
};
const ANSWER = {
  mode: 'multi',
  lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [],
  placement: { adults: { party: 4, placed: 4, gapText: null }, children: { party: 0, placed: 0, gapText: null }, babies: { party: 0, placed: 0, gapText: null } },
  summary: { ok: true, text: '4 personnes, toutes couchées' },
  suggestion: null,
  tiles: { properties: [], extraBeds: [] },
};

function Harness({ bookingId }) {
  const [drafts, setDrafts] = useState({ [ID]: DRAFT });
  // date-literal-ok: dates only travel to the mocked API, nothing compares them with today
  const [form, setForm] = useState({ startDate: '2027-05-15', endDate: '2027-05-18', adults: 4, children: 0, babies: 0 });
  const setPluginDraft = useCallback((id, value) => setDrafts((prev) => ({ ...prev, [id]: typeof value === 'function' ? value(prev[id]) : value })), []);
  return (
    <ThemeProvider theme={theme}>
      <CompositionCard
        form={form}
        updateForm={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
        pluginDrafts={drafts}
        setPluginDraft={setPluginDraft}
        properties={PROPERTIES}
        placementAnchorId="placement-anchor"
        bookingId={bookingId}
      />
    </ThemeProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  resetPreview();
  pricingApi.previewPrivatizationQuote.mockResolvedValue(ANSWER);
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({ placed: [] });
});

describe('CompositionCard preview — the stored stay is excluded from « pris par »', () => {
  it('sends the bookingId of a stored stay', async () => {
    render(<Harness bookingId={42} />);
    await waitFor(() => expect(pricingApi.previewPrivatizationQuote).toHaveBeenCalled());
    expect(pricingApi.previewPrivatizationQuote).toHaveBeenCalled();
    expect(pricingApi.previewPrivatizationQuote.mock.calls[0][0].bookingId).toBe(42);
  });

  it('sends a null bookingId for a new stay', async () => {
    render(<Harness bookingId={null} />);
    await waitFor(() => expect(pricingApi.previewPrivatizationQuote).toHaveBeenCalled());
    expect(pricingApi.previewPrivatizationQuote.mock.calls[0][0].bookingId).toBeNull();
  });
});
