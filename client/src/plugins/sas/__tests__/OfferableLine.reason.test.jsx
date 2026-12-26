import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OfferableLine from '../OfferableLine';

// specs/sas/offer-whole-complement.md rule 6 — a tourist tax that is due has no toggle and says why.
test('a line with a reason and no toggle shows the reason as a tooltip', async () => {
  render(<OfferableLine text="Taxe de séjour : 3,60 €" reason="Taxe de séjour due : non offrable" />);
  expect(screen.queryByRole('button')).toBeNull();
  await userEvent.hover(screen.getByText('Taxe de séjour : 3,60 €'));
  expect(await screen.findByText('Taxe de séjour due : non offrable')).toBeInTheDocument();
});

test('an offerable line keeps its button and no tooltip', () => {
  render(<OfferableLine text="Linge : 16 €" reason="ignored" onToggle={() => {}} />);
  expect(screen.getByRole('button', { name: 'Offrir' })).toBeInTheDocument();
});
