/** ImageBlock — one photo and its caption (rule 18 `image`); `GalleryBlock` — a horizontal strip of them. A tap opens it full screen. */
import { useState } from 'react';
import { srcSetOf } from '../Photo';
import PhotoViewer from '../PhotoViewer';
import { useT } from '../../i18n';

export function Figure({ image, caption, onOpen }) {
  const t = useT();
  return (
    <figure className="bimg">
      <button type="button" aria-label={t('viewer.open', { alt: image.alt || '' })} onClick={onOpen}>
        <img src={image.url} srcSet={srcSetOf(image.sizes)} sizes="(min-width: 900px) 680px, 100vw" alt={image.alt || ''} width={image.width} height={image.height} loading="lazy" decoding="async" />
      </button>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

function Photos({ items }) {
  const [at, setAt] = useState(null);
  return (
    <>
      {items.map((item, i) => <Figure key={item.image.url || i} image={item.image} caption={item.caption} onOpen={() => setAt(i)} />)}
      {at === null ? null : <PhotoViewer items={items.map((item) => ({ image: item.image, text: item.caption }))} start={at} onClose={() => setAt(null)} />}
    </>
  );
}

export default function ImageBlock({ block }) {
  return <Photos items={[block]} />;
}

export function GalleryBlock({ block }) {
  return <div className="gallery"><Photos items={block.items} /></div>;
}
