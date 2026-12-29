/** PortraitsBlock — one card per animal or person: photo, name, short line; a tap opens it full screen with its text (`portraits`). */
import { useState } from 'react';
import PhotoViewer from '../PhotoViewer';
import { thumbOf } from '../../utils/estateView';

export default function PortraitsBlock({ block }) {
  const [at, setAt] = useState(null);
  return (
    <div className="portraits">
      {block.items.map((item, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <button key={i} type="button" onClick={() => setAt(i)}>
          {item.image ? <img src={thumbOf(item.image)} alt="" loading="lazy" decoding="async" /> : <span className="ph fallback" />}
          <span className="t"><b>{item.name}</b>{item.line ? <span>{item.line}</span> : null}</span>
        </button>
      ))}
      {at === null ? null : (
        <PhotoViewer items={block.items.map((item) => ({ image: item.image, title: item.name, line: item.line, text: item.text }))} start={at} onClose={() => setAt(null)} />
      )}
    </div>
  );
}
