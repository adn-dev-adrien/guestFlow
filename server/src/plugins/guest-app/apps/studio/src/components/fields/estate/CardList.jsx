/**
 * The cards of the estate (specs/guest-app/guest-app-estate-map.md rule 18): « À placer » first, then the placed ones in the guests' order, which the
 * operator changes by dragging or with « Monter » / « Descendre » on the open card. A card « À placer » is dragged onto the map.
 *
 * Props: `cards` (stored), `selectedId`, `onSelect(card)`, `onOrder(ids)`, `busy`, `pointAt(x, y)` (the map point under a
 * viewport position, null outside the map; not given when the map cannot load: nothing to drag to), `onDropOver(over)`, `onPlace(id, position)`, `texts`.
 */
import { useContext } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import SortableList, { moveItem } from '../../SortableList';
import { MediaContext, thumbOf } from '../../MediaDialog';
import { isPlaced } from '../../../utils/estateCard';
import PlaceHandle from './PlaceHandle';

const usePhoto = (card) => {
  const { library } = useContext(MediaContext);
  return thumbOf(card.cover) || thumbOf(library.find((m) => m.id === card.coverMediaId));
};

function Row({ card, selected, onSelect, texts }) {
  const photo = usePhoto(card);
  return (
    <ButtonBase
      onClick={() => onSelect(card)}
      aria-current={selected ? 'true' : undefined}
      sx={{ display: 'flex', width: '100%', minWidth: 0, gap: 1, minHeight: 56, p: 0.75, borderRadius: 2, justifyContent: 'flex-start', textAlign: 'left', bgcolor: selected ? 'action.selected' : undefined }}
    >
      <Box sx={{ width: 42, height: 42, flexShrink: 0, borderRadius: '50%', bgcolor: 'action.hover', backgroundImage: photo ? `url("${encodeURI(photo)}")` : undefined, backgroundSize: 'cover', backgroundPosition: 'center' }} />
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{card.title.fr || texts.untitled}</Typography>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>{card.published ? texts.online : texts.draft}</Typography>
      </Box>
    </ButtonBase>
  );
}

function UnplacedRow({ card, selected, onSelect, busy, pointAt, onDropOver, onPlace, texts }) {
  const photo = usePhoto(card);
  return (
    <Box sx={{ display: 'flex', alignItems: 'center' }}>
      <PlaceHandle
        label={texts.dragHandle.replace('{title}', card.title.fr || texts.untitled)}
        photo={photo}
        disabled={busy || !pointAt}
        pointAt={pointAt}
        onDropOver={onDropOver}
        onDrop={(position) => onPlace(card.id, position)}
      />
      <Row card={card} selected={selected} onSelect={onSelect} texts={texts} />
    </Box>
  );
}

export default function CardList({
  cards, selectedId, onSelect, onOrder, busy, pointAt, onDropOver, onPlace, texts,
}) {
  const unplaced = cards.filter((c) => !isPlaced(c));
  const placed = cards.filter(isPlaced);
  return (
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'minmax(0,1fr)' }}>
      {unplaced.length ? (
        <Box role="group" aria-label={texts.unplaced}>
          <Typography component="h2" variant="panelLabel" sx={{ display: 'block' }}>{texts.unplaced}</Typography>
          {pointAt ? <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mb: 0.5 }}>{texts.dragHint}</Typography> : null}
          {unplaced.map((card) => (
            <UnplacedRow key={card.id} card={card} selected={card.id === selectedId} onSelect={onSelect} busy={busy} pointAt={pointAt} onDropOver={onDropOver} onPlace={onPlace} texts={texts} />
          ))}
        </Box>
      ) : null}
      {placed.length ? (
        <SortableList
          items={placed}
          getKey={(c) => c.id}
          label={(c) => c.title.fr || texts.untitled}
          onMove={(from, to) => onOrder([...unplaced, ...moveItem(placed, from, to)].map((c) => c.id))}
          renderItem={(card, { handle, up, down }) => (
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                {handle}
                <Row card={card} selected={card.id === selectedId} onSelect={onSelect} texts={texts} />
              </Box>
              {card.id === selectedId ? <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', pt: 0.5 }}>{up}{down}</Box> : null}
            </Box>
          )}
        />
      ) : null}
    </Box>
  );
}
