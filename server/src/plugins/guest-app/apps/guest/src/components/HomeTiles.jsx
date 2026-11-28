/**
 * HomeTiles — the home's quick tiles (specs/guest-app/guest-app-local-amenities.md rules 19-23): up to six the 3 × 2 grid, more than
 * six one endless row on a phone (`TileCarousel`), two lines or one line on a wide screen. The guest home and the Studio's phone
 * preview both draw it, so the preview cannot show what guests do not get.
 *
 * Props: `tiles` (each with a unique `key`), `renderTile(tile, copyProps)`, `wide` (the two-pane layout).
 */
import TileCarousel from './TileCarousel';

export const MAX_GRID_TILES = 6;

export default function HomeTiles({ tiles, renderTile, wide }) {
  if (!tiles.length) return null;
  const many = tiles.length > MAX_GRID_TILES;
  if (many && !wide) return <TileCarousel items={tiles} renderItem={renderTile} />;
  return (
    <div className={`tiles n${tiles.length}${many ? ' many' : ''}`} style={many ? { '--n': tiles.length, '--cols': Math.ceil(tiles.length / 2) } : undefined}>
      {tiles.map((tile) => renderTile(tile))}
    </div>
  );
}
