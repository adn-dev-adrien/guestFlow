/** TimelineBlock — the steps of a place's history, each with its photos (`timeline`). */
import { useState } from 'react';
import PhotoStrip from './PhotoStrip';
import PhotoViewer from '../PhotoViewer';

export default function TimelineBlock({ block }) {
  const [at, setAt] = useState(null);
  const all = block.steps.flatMap((step) => step.images || []);
  let before = 0;
  return (
    <div>
      <ol className="timeline">
        {block.steps.map((step, i) => {
          const offset = before;
          const images = step.images || [];
          before += images.length;
          return (
            // eslint-disable-next-line react/no-array-index-key
            <li key={i}>
              {step.date ? <small>{step.date}</small> : null}
              {step.title ? <h3>{step.title}</h3> : null}
              {step.text ? <p>{step.text}</p> : null}
              {images.length ? <PhotoStrip images={images} onOpen={(n) => setAt(offset + n)} /> : null}
            </li>
          );
        })}
      </ol>
      {at === null ? null : <PhotoViewer items={all.map((image) => ({ image }))} start={at} onClose={() => setAt(null)} />}
    </div>
  );
}
