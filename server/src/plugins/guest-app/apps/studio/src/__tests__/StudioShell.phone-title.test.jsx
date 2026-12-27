// specs/guest-app/guest-app-studio-subject-interface.md rule 34 (loop dec3 guest-shop-11) — on a phone the page bar leaves its title to the top bar: the studio's top bar shows the
// open screen's title there, and « Studio du livret » where no screen is open or the screen is wide.
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import PageActionBar from '@guestflow/components/PageActionBar';
import StudioShell from '../components/StudioShell';
import { GROUPS, renderStudio } from './studioFixtures';

const phone = (wide) => {
  window.matchMedia = vi.fn((query) => ({
    matches: wide ? query.includes('min-width:900px') : query.includes('max-width'), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }));
};

describe('StudioShell — the page title on a phone', () => {
  it('shows the screen title in the top bar below 900 px', () => {
    phone(false);
    renderStudio(<StudioShell groups={GROUPS}><PageActionBar title="Boutique" /></StudioShell>, { route: '/logement/1/boutique' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Boutique');
  });

  it('keeps « Studio du livret » on a wide screen', () => {
    phone(true);
    renderStudio(<StudioShell groups={GROUPS}><PageActionBar title="Boutique" /></StudioShell>, { route: '/logement/1/boutique' });
    expect(screen.getAllByRole('heading', { level: 1 })[0]).toHaveTextContent('Studio du livret');
  });
});
