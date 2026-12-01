// specs/plugins/plugins-phase-1-sdk.md rule 54 (reading of 2026-12-01) — the SDK's fiche and SAS components load on demand:
// a block suspends behind its page's boundary until the bundle is there, then renders; one mounted after that renders at once.
import React, { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

describe('LazyFicheComponents', () => {
  it('suspends a block until the bundle arrives, then shows it', async () => {
    vi.resetModules();
    const { LazyFicheSectionCard } = await import('../LazyFicheComponents');
    render(
      <Suspense fallback={<span>page loading</span>}>
        <LazyFicheSectionCard title="Séance" data-testid="card">contenu</LazyFicheSectionCard>
      </Suspense>,
    );
    expect(screen.getByText('page loading')).toBeInTheDocument();
    expect(await screen.findByTestId('card')).toHaveTextContent('contenu');
    expect(screen.queryByText('page loading')).not.toBeInTheDocument();
  });

  it('renders a block at once, without suspending, once the bundle is loaded', async () => {
    vi.resetModules();
    const { LazyFicheSectionCard, preloadFicheComponents } = await import('../LazyFicheComponents');
    await preloadFicheComponents();
    render(
      <Suspense fallback={<span>page loading</span>}>
        <LazyFicheSectionCard title="Séance" data-testid="card">contenu</LazyFicheSectionCard>
      </Suspense>,
    );
    expect(screen.getByTestId('card')).toBeInTheDocument();
    expect(screen.queryByText('page loading')).not.toBeInTheDocument();
  });
});
