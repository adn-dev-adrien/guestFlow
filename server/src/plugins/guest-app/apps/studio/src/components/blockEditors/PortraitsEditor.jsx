/** `portraits` (specs/guest-app/guest-app-estate-map.md rules 14, 21): one entry per photo, with a name, a short line and a text. */
import { useRef } from 'react';
import { Box, TextField } from '@mui/material';
import MediaPicker from '../MediaPicker';
import BilingualField from '../BilingualField';
import PhotoDrop from '../PhotoDrop';
import RepeatedRows from './RepeatedRows';

const MAX = 60;

export default function PortraitsEditor({ data, onChange }) {
  const latest = useRef(data);
  latest.current = data;
  const add = (medias) => onChange({
    items: [...(latest.current.items || []), ...medias.map((m) => ({ mediaId: m.id, name: '' }))].slice(0, MAX),
  });
  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      <PhotoDrop label="Ajouter des photos" onAdd={add} />
      <RepeatedRows
        rows={data.items || []}
        max={MAX}
        onChange={(items) => onChange({ items })}
        newRow={() => ({ mediaId: null, name: '' })}
        addLabel="Ajouter un portrait"
        rowLabel={(i) => `le portrait ${i + 1}`}
        renderRow={(row, index, update) => (
          <Box sx={{ display: 'grid', gap: 1.5 }}>
            <MediaPicker label={`Portrait ${index + 1}`} mediaId={row.mediaId || null} removable={false} onChange={(mediaId) => update({ mediaId })} />
            <TextField label="Nom" value={row.name || ''} onChange={(e) => update({ name: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
            <BilingualField label="En une ligne (facultatif)" value={row.line} maxLength={120} onChange={(line) => update({ line })} />
            <BilingualField label="Texte (facultatif)" value={row.text} multiline maxLength={2000} onChange={(text) => update({ text })} />
          </Box>
        )}
      />
    </Box>
  );
}
