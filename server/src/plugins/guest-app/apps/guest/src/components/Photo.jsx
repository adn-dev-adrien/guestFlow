/**
 * Photo — a photo surface (`.ph`): the server's image when there is one, the estate's fallback ground
 * otherwise, the site's scrim when text sits on it (§6.1 `scrim`, §6.3 photography).
 *
 * Props: `src` (url or null), `sizes` (`{ 400, 800, 1600 }` from the media payload, optional), `alt`
 * (empty = decorative), `scrim`, `fallback` ('forest' | 'night' | 'map'), `as` (element, default `div`),
 * `className`, `style`, `children`, any other prop goes to the element (a photo can be a button). An image that fails to load gives the surface its fallback ground,
 * never the browser's broken-image glyph.
 */
import { useEffect, useState } from 'react';

export function srcSetOf(sizes) {
  if (!sizes) return undefined;
  return Object.entries(sizes).map(([w, url]) => `${url} ${w}w`).join(', ');
}

export default function Photo({
  src, sizes, alt = '', scrim = false, fallback = 'forest', as: Tag = 'div', className = '', style, children, imgSizes = '100vw', ...rest
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  const shown = src && !failed ? src : null;
  const cls = ['ph', scrim ? 'scrim' : '', shown ? '' : (fallback === 'night' ? 'fallback-night' : fallback === 'map' ? 'fallback-map' : 'fallback'), className].filter(Boolean).join(' ');
  return (
    <Tag className={cls} style={style} {...rest}>
      {shown ? <img className="fill" src={shown} onError={() => setFailed(true)} srcSet={srcSetOf(sizes)} sizes={imgSizes} alt={alt} loading="lazy" decoding="async" /> : null}
      {children}
    </Tag>
  );
}
