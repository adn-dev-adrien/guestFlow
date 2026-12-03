// specs/guest-app/guest-app-come-to-estate.md rule 6 — the app back in the foreground reads `/me` again, at most once a minute.
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FOREGROUND_READ_MS } from '../hooks/useSession';
import { api } from '../services/api';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';

afterEach(() => { vi.restoreAllMocks(); });

describe('SessionProvider — back in the foreground (rule 6)', () => {
  it('reads the session again after a minute, not before', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    stubApi(baseRoutes());
    const me = vi.spyOn(api, 'me');
    renderApp('/');
    await screen.findByRole('button', { name: /Portail/ });
    const reads = me.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(me.mock.calls.length).toBe(reads);
    const later = Date.now() + FOREGROUND_READ_MS + 1000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(me.mock.calls.length).toBe(reads + 1));
  });
});
