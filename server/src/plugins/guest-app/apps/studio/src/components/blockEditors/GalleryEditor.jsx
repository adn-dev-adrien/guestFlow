/** `gallery` (rule 18): up to 30 photos, each with an optional caption; several may be added at once. */
import { useRef } from 'react';
import { Box } from '@mui/material';
import MediaPicker from '../MediaPicker';
import BilingualField from '../BilingualField';
import PhotoDrop from '../PhotoDrop';
import RepeatedRows from './RepeatedRows';

const MAX = 30;

export default function GalleryEditor({ data, onChange }) {
  // Photos arrive after their upload: they join the rows as they are then, not as they were when it started.
  const latest = useRef(data);
  latest.current = data;
  const add = (medias) => onChange({
    items: [...(latest.current.items || []).filter((row) => row.mediaId), ...medias.map((m) => ({ mediaId: m.id }))].slice(0, MAX),
  });
  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      <PhotoDrop label="Ajouter des photos" onAdd={add} />
      <RepeatedRows
        rows={data.items || []}
        max={MAX}
        onChange={(items) => onChange({ items })}
        newRow={() => ({ mediaId: null })}
        addLabel="Ajouter une photo"
        rowLabel={(i) => `la photo ${i + 1}`}
        renderRow={(row, index, update) => (
          <Box sx={{ display: 'grid', gap: 1.5 }}>
            <MediaPicker label={`Photo ${index + 1}`} mediaId={row.mediaId || null} removable={false} onChange={(mediaId) => update({ mediaId })} />
            <BilingualField label="Légende (facultatif)" value={row.caption} maxLength={240} onChange={(caption) => update({ caption })} />
          </Box>
        )}
      />
    </Box>
  );
}
