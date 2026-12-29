/** BeforeAfterBlock — two photos compared by a slider; the slider is a range input, so the arrows move it (`beforeAfter`). */
import { useState } from 'react';
import { srcSetOf } from '../Photo';
import { useT } from '../../i18n';

export default function BeforeAfterBlock({ block }) {
  const t = useT();
  const [split, setSplit] = useState(50);
  const { before, after, caption } = block;
  if (!before || !after) return null;
  const img = (image, label) => <img src={image.url} srcSet={srcSetOf(image.sizes)} sizes="(min-width: 900px) 420px, 100vw" alt={image.alt || label} loading="lazy" decoding="async" />;
  return (
    <figure className="bimg">
      <div className="beforeafter" style={{ '--x': `${split}%` }}>
        {img(before, t('beforeAfter.before'))}
        {img(after, t('beforeAfter.after'))}
        <span className="tag before" aria-hidden="true">{t('beforeAfter.before')}</span>
        <span className="tag after" aria-hidden="true">{t('beforeAfter.after')}</span>
        <input type="range" min="0" max="100" value={split} aria-label={t('beforeAfter.slider')} onChange={(e) => setSplit(Number(e.target.value))} />
      </div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}
