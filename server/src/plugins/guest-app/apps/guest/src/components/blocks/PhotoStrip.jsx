/**
 * PhotoStrip — a row of photos, each opening the viewer on the whole set.
 *
 * Props: `images` (media views), `onOpen(index)`.
 */
import { srcSetOf } from '../Photo';
import { useT } from '../../i18n';

export default function PhotoStrip({ images, onOpen }) {
  const t = useT();
  return (
    <div className="photostrip">
      {images.map((image, i) => (
        <button key={image.url} type="button" aria-label={t('viewer.open', { alt: image.alt || '' })} onClick={() => onOpen(i)}>
          <img src={image.url} srcSet={srcSetOf(image.sizes)} sizes="(min-width: 900px) 340px, 80vw" alt="" loading="lazy" decoding="async" />
        </button>
      ))}
    </div>
  );
}
