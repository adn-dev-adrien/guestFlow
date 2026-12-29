// A block editor with its draft and the screen's media.
import { useState } from 'react';
import { MediaContext } from '../components/MediaDialog';
import { renderStudio } from './studioFixtures';

function Host({ Editor, initial, media, onData }) {
  const [data, setData] = useState(initial);
  return (
    <MediaContext.Provider value={media}>
      <Editor data={data} onChange={(next) => { setData(next); onData(next); }} />
    </MediaContext.Provider>
  );
}

export const renderEditor = (Editor, initial, media, onData = () => {}) => renderStudio(
  <Host Editor={Editor} initial={initial} media={{ library: [], upload: null, uploadVideo: null, ...media }} onData={onData} />,
);

export const photo = (name) => new File(['x'], name, { type: 'image/jpeg' });
