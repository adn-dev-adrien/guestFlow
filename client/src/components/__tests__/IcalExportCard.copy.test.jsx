// specs/platforms/ical-export-guest-privacy.md (amended 2026-10-18) — the export card's title and line: no emoji,
// no « vous », and it says only the dates leave GuestFlow.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getIcalToken: vi.fn() }));
const apiDomains = await vi.hoisted(async () => (await import('../../__tests__/apiDomainMocks')).apiDomainMocks(() => ({ default: api })));
vi.mock('../../services/settingsApi', () => apiDomains.settings());
vi.mock('../../services/clientsApi', () => apiDomains.clients());
vi.mock('../../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../../services/pricingApi', () => apiDomains.pricing());
vi.mock('../../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../../services/paymentsApi', () => apiDomains.payments());
vi.mock('../../services/financeApi', () => apiDomains.finance());
vi.mock('../../services/emailsApi', () => apiDomains.emails());
vi.mock('../../services/devisApi', () => apiDomains.devis());
vi.mock('../../services/calendarApi', () => apiDomains.calendar());
vi.mock('../../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../../services/pluginsApi', () => apiDomains.plugins());

import IcalExportCard from '../IcalExportCard';

test('the card reads « Lien d’export iCal » and shows the link', async () => {
  api.getIcalToken.mockResolvedValue({ url: 'https://gf.example/api/ical/export/abc' });
  render(<IcalExportCard propertyId={1} propertyName="La Granja" />);
  expect(await screen.findByDisplayValue('https://gf.example/api/ical/export/abc')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Lien d’export iCal' })).toBeInTheDocument();
  expect(screen.getByText(/bloquer les dates prises ici\. Seules les dates sont transmises\./)).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/📅|Utilisez|vos réservations/);
});
