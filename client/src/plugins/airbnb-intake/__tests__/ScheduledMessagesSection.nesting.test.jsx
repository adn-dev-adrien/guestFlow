// specs/platforms/airbnb-scheduled-messages.md rule 12 — the pasted text sits in a status card's value (a paragraph): no block element inside it, so React logs no invalid-nesting error.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getAirbnbScheduledMessages: vi.fn(), markAirbnbMessageCopied: vi.fn() }));
const showError = vi.hoisted(() => vi.fn());
vi.mock('../../sdk', async () => ({
  api,
  useToast: () => ({ showError }),
  PageTabs: (await vi.importActual('../../../components/PageTabs')).default,
  StatusCard: (await vi.importActual('../../../components/StatusCard')).default,
  ErrorAlert: (await vi.importActual('../../../components/ErrorAlert')).default,
  LoadingState: (await vi.importActual('../../../components/LoadingState')).default,
}));

import ScheduledMessagesSection from '../ScheduledMessagesSection';



const card = (key) => ({
  key, title: 'Confirmation', schedule: 'Après la réservation', text: 'Bonjour [Prénom du voyageur],\nRépondez à ce mail.', leftOut: [], emailLines: ['Répondez à ce mail.'], state: 'never', copiedAt: null, textHash: `h-${key}`,
});

afterEach(() => vi.clearAllMocks());

test('the text blocks render without a <div> inside a <p>', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [{ propertyId: 1, name: 'Gîte', hasStayApp: true, hostSet: true, messages: [card('confirmation')] }] });
  const { container } = render(<ScheduledMessagesSection />);
  await screen.findByText('Confirmation · Après la réservation');
  expect(container.querySelectorAll('p div')).toHaveLength(0);
  expect(error.mock.calls.filter((c) => String(c[0]).includes('cannot be a descendant'))).toHaveLength(0);
  error.mockRestore();
});
