import { forwardRef, useImperativeHandle } from 'react';
import { camera, flyTo, pointAt } from './estateFixtures';

const EstateMap = forwardRef(function EstateMap({ cards, onSelect, onMove, onMapClick, onFail }, ref) {
  useImperativeHandle(ref, () => ({ flyTo, overview: () => {}, camera, pointAt }), []);
  return (
    <div>
      <button type="button" onClick={() => onMapClick({ lat: 45.161, lng: 4.629 })}>map</button>
      <button type="button" onClick={onFail}>fail</button>
      {cards.filter((c) => c.lat !== null).map((c) => (
        <span key={c.id}>
          <button type="button" onClick={() => onSelect(c)}>pin {c.title}</button>
          <button type="button" onClick={() => onMove(c.id, { lat: 45.2, lng: 4.7 })}>drag {c.title}</button>
        </span>
      ))}
    </div>
  );
});

export default EstateMap;
