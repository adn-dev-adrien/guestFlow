// The estate screen as GuestFlow describes it, and a stand-in for the guest's MapLibre map (no WebGL under jsdom).
import { useState } from 'react';
import { vi } from 'vitest';
import PageActionBar from '@guestflow/components/PageActionBar';
import EstateMapField from '../components/fields/EstateMapField';
import { MediaContext } from '../components/MediaDialog';
import { fakeCtx, renderStudio } from './studioFixtures';

export const camera = vi.fn();
export const flyTo = vi.fn();
export const pointAt = vi.fn();

export const TEXTS = {
  addLabel: 'Ajouter', importLabel: 'Importer', exportLabel: 'Exporter', emptyMessage: 'Aucune fiche', unplaced: 'À placer',
  dragHint: 'Glisser sur la carte', dragHandle: 'Placer {title}',
  placeHint: 'Toucher la carte pour placer la fiche.', online: 'En ligne', draft: 'Brouillon', visibility: 'Visible', visibleNow: 'Tout de suite',
  visibleFromArrival: 'À partir du jour d’arrivée', title: 'Titre', teaser: 'Accroche', cover: 'Couverture', viewTitle: 'Vue',
  setView: 'Régler la vue', keepView: 'Garder cette vue', resetView: 'Vue par défaut', blocks: 'Contenu', addBlock: 'Ajouter un bloc',
  removeBlock: 'Retirer ce bloc', preview: 'Aperçu', removeLabel: 'Supprimer',
  confirmRemove: { title: 'Supprimer cette fiche ?', message: '« {title} » disparaît de la carte.', confirmLabel: 'Supprimer' },
  saved: 'Enregistré.', removed: 'Fiche supprimée.', imported: 'Fiche importée en brouillon.', newCard: 'Nouvelle fiche', untitled: 'Sans titre',
  needTitle: 'Il manque le titre.', needCover: 'Il manque la photo de couverture.', needPosition: 'Il manque la position sur la carte.',
  saveFirst: 'Enregistrer d’abord.', viewHint: 'Tourner et zoomer la carte.', mapUnavailable: 'Carte indisponible.', importRefused: 'Import refusé',
};

export const card = (over = {}) => ({
  id: 1, title: { fr: 'Les brebis' }, teaser: null, coverMediaId: null, cover: null, lat: 45.16, lng: 4.62,
  view: { zoom: 18.4, bearing: 0, pitch: 56 }, fromArrival: false, published: false, blocks: [], ...over,
});

export const FIELD = {
  key: 'estateMap',
  props: {
    models: [
      { key: 'animals', label: 'Animaux', blocks: [{ type: 'text', data: {} }, { type: 'portraits', data: {} }, { type: 'callout', data: { tone: 'info' } }] },
      { key: 'blank', label: 'Page blanche', blocks: [] },
    ],
    blockTypes: [{ type: 'text', label: 'Texte' }, { type: 'portraits', label: 'Portraits' }, { type: 'callout', label: 'Encadré' }],
    placeCategories: [], pages: [], soldItems: [],
    limits: { title: 80, teaser: 120, blocks: 60 },
    texts: TEXTS,
  },
};

export const valueOf = (cards) => ({ center: { lat: 45.16, lng: 4.62 }, maxKm: 5, defaultView: { zoom: 18.4, bearing: 0, pitch: 56 }, cards });

function Host({ cards, ctx, media, upload }) {
  const [bar, setBar] = useState(null);
  const [value] = useState(() => valueOf(cards));
  const [context] = useState(() => fakeCtx({ screen: { title: 'Le domaine' }, ...ctx, setBar }));
  return (
    <MediaContext.Provider value={{ library: media, upload }}>
      {bar ? <PageActionBar {...bar} /> : null}
      <EstateMapField field={FIELD} value={value} ctx={context} />
    </MediaContext.Provider>
  );
}

export const renderEstate = ({ cards = [], ctx = {}, media = [], upload = async () => ({}) } = {}) => renderStudio(<Host cards={cards} ctx={ctx} media={media} upload={upload} />);
