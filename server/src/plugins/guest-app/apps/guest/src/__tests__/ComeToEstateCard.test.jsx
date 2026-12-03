// specs/guest-app/guest-app-come-to-estate.md rules 1, 10 and §6 — the card in the server's words, its button the app's directions link, absent when the server sends nothing.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ComeToEstateCard from '../components/ComeToEstateCard';

const CARD = {
  eyebrow: 'Itinéraire',
  title: 'Venir au domaine',
  detail: 'Domaine Solio, Satillieu',
  action: 'Ouvrir l’itinéraire',
  links: {
    google: 'https://www.google.com/maps/dir/?api=1&destination=Domaine%20Solio%2C%20Satillieu&destination_place_id=ChIJQ54WMBRt9UcR9apn9d21DnM&travelmode=driving',
    googleApp: 'comgooglemaps://?daddr=Domaine%20Solio%2C%20Satillieu&directionsmode=driving',
    appleApp: 'maps://?daddr=45.1615892,4.6299588&dirflg=d',
  },
};

describe('ComeToEstateCard', () => {
  it('shows the eyebrow, the title, the name and one link to the Google directions URL', () => {
    render(<ComeToEstateCard card={CARD} />);
    expect(screen.getByText('Itinéraire')).toBeInTheDocument();
    expect(screen.getByText('Venir au domaine')).toBeInTheDocument();
    expect(screen.getByText('Domaine Solio, Satillieu')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Ouvrir l’itinéraire' });
    expect(link).toHaveAttribute('href', CARD.links.google);
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('draws nothing without a card or without links', () => {
    const { container, rerender } = render(<ComeToEstateCard card={undefined} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ComeToEstateCard card={{ ...CARD, links: undefined }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
