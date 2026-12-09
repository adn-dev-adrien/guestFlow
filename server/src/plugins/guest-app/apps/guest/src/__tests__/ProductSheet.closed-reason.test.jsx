// specs/guest-app/guest-app-bath-session-access.md rule 18 (loop December R2, guest-app-bath-demo-6b) — an article opened while the shop is closed prints the shop's own
// `closedReason` (« Mon bain »: « Les commandes sont closes. »), never « Disponible pendant votre séjour. » when the server says why.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ProductSheet from '../components/ProductSheet';
import { LangContext } from '../i18n';
import { item } from './guestFixtures';

const show = (props) => render(<LangContext.Provider value="fr"><ProductSheet item={item()} category="Boissons" open onClose={() => {}} onAdd={() => {}} {...props} /></LangContext.Provider>);

describe('ProductSheet — closed shop', () => {
  it('rule 18: the shop\'s closed reason is the sentence', () => {
    show({ readOnly: true, closedReason: 'Les commandes sont closes.' });
    expect(screen.getByText('Les commandes sont closes.')).toBeInTheDocument();
    expect(screen.queryByText('Disponible pendant votre séjour.')).toBeNull();
  });
  it('rule 18: with no reason the stay sentence stays', () => {
    show({ readOnly: true });
    expect(screen.getByText('Disponible pendant votre séjour.')).toBeInTheDocument();
  });
});
