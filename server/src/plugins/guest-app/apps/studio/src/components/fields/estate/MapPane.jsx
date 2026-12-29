/**
 * The map of the Studio's « Le domaine » screen (specs/guest-app/guest-app-estate-map.md rules 18-20): the guest's own `EstateMap`, loaded when the screen
 * opens, with the hint of what a touch does.
 *
 * Props: `mapRef`, `cards` (guest shape), `center`, `selectedId`, `placing` (a touch places the card, pins let it through),
 * `framing` (« Régler la vue »), `dropOver` (a card dragged from the list is over the map), `onSelect(card)`, `onMove(id, position)`, `onPlace(position)`, `onKeepView()`, `texts`.
 */
import {
  Suspense, lazy, useState,
} from 'react';
import {
  Box, Button, Paper, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import LoadingState from '@guestflow/components/LoadingState';
import EmptyState from '@guestflow/components/EmptyState';

const EstateMap = lazy(() => import('@guest/components/EstateMap'));

export default function MapPane({
  mapRef, cards, center, selectedId, placing, framing, dropOver, onSelect, onMove, onPlace, onKeepView, texts,
}) {
  const theme = useTheme();
  // Below three columns the map sits in the middle of the page: one finger scrolls the page.
  const stacked = useMediaQuery(theme.breakpoints.down('lg'), { noSsr: true });
  const [failed, setFailed] = useState(false);
  return (
    <Box
      sx={{
        position: 'relative', overflow: 'hidden', borderRadius: 1, border: 1, borderColor: 'divider',
        ...(dropOver ? { outline: `3px solid ${theme.palette.primary.main}` } : {}), height: { xs: '60vh', lg: 'calc(100vh - 200px)' }, minHeight: 320,
        // What the guest app's map rules read from their page.
        '--sat': '0px', '--body': theme.typography.fontFamily, '--ease-out': 'cubic-bezier(.22,1,.36,1)',
        ...(placing ? { '& .est-pin': { pointerEvents: 'none' }, '& .maplibregl-canvas': { cursor: 'crosshair' } } : {}),
      }}
    >
      {failed ? <EmptyState message={texts.mapUnavailable} /> : (
        <Suspense fallback={<LoadingState />}>
          <EstateMap
            key={stacked ? 'stacked' : 'column'}
            ref={mapRef}
            cards={cards}
            center={center}
            selectedId={selectedId}
            onSelect={onSelect}
            onMove={onMove}
            onMapClick={(position) => { if (placing) onPlace(position); }}
            onFail={() => setFailed(true)}
            pageGestures={stacked ? { touch: texts.mapTwoFingers, wheel: texts.mapWheel } : null}
            draggable
            showDrafts
          />
        </Suspense>
      )}
      {placing || framing ? (
        <Paper role="status" sx={{ position: 'absolute', zIndex: 3, left: 12, right: 12, top: 20, p: 1.5, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="body2" sx={{ flex: '1 1 180px' }}>{placing ? texts.placeHint : texts.viewHint}</Typography>
          {framing && !placing ? <Button variant="contained" onClick={onKeepView} sx={{ minHeight: 44 }}>{texts.keepView}</Button> : null}
        </Paper>
      ) : null}
    </Box>
  );
}
