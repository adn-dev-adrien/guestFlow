/** `timeline` (specs/guest-app/guest-app-estate-map.md rules 14, 21): steps with a free date, a title, a text and up to 12 photos. */
import { useContext, useRef } from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import BilingualField from '../BilingualField';
import PhotoDrop from '../PhotoDrop';
import { MediaContext, thumbOf } from '../MediaDialog';
import RepeatedRows from './RepeatedRows';

const MAX_STEPS = 40;
const MAX_PHOTOS = 12;

function StepPhotos({ ids, onRemove }) {
  const { library } = useContext(MediaContext);
  if (!ids.length) return null;
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      {ids.map((id, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Box key={`${id}-${i}`} sx={{ position: 'relative' }}>
          <Box component="img" src={thumbOf(library.find((m) => m.id === id)) || undefined} alt={`Photo ${i + 1}`} sx={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 1, display: 'block' }} />
          <Tooltip title="Retirer">
            <IconButton aria-label={`Retirer la photo ${i + 1}`} onClick={() => onRemove(i)} sx={{ position: 'absolute', top: 0, right: 0, width: 44, height: 44, color: 'common.white', textShadow: '0 0 4px #000' }}>
              <CloseIcon fontSize="small" sx={{ filter: 'drop-shadow(0 0 3px #000)' }} />
            </IconButton>
          </Tooltip>
        </Box>
      ))}
    </Box>
  );
}

export default function TimelineEditor({ data, onChange }) {
  const latest = useRef(data);
  latest.current = data;
  // Each step's own name, kept while steps are added or removed: photos that finish uploading find their step again.
  const next = useRef(0);
  const names = useRef([]);
  while (names.current.length < (data.steps || []).length) names.current.push(next.current++);
  const setSteps = (steps) => {
    const before = latest.current.steps || [];
    const named = names.current;
    names.current = steps.map((step, i) => {
      const at = before.indexOf(step);
      if (at !== -1) return named[at];
      return steps.length === before.length ? named[i] : next.current++;
    });
    onChange({ steps });
  };
  const addPhotos = (name) => (medias) => onChange({
    steps: latest.current.steps.map((step, i) => (names.current[i] === name
      ? { ...step, mediaIds: [...(step.mediaIds || []), ...medias.map((m) => m.id)].slice(0, MAX_PHOTOS) }
      : step)),
  });
  return (
    <RepeatedRows
      rows={data.steps || []}
      max={MAX_STEPS}
      onChange={setSteps}
      newRow={() => ({ date: { fr: '', en: '' }, title: { fr: '', en: '' }, mediaIds: [] })}
      addLabel="Ajouter une étape"
      rowLabel={(i) => `l’étape ${i + 1}`}
      renderRow={(row, index, update) => (
        <Box sx={{ display: 'grid', gap: 1.5 }}>
          <BilingualField label={`Étape ${index + 1} : date`} value={row.date} required maxLength={60} placeholder={{ fr: 'Printemps 2022' }} onChange={(date) => update({ date })} />
          <BilingualField label="Titre" value={row.title} required maxLength={120} onChange={(title) => update({ title })} />
          <BilingualField label="Texte (facultatif)" value={row.text} multiline maxLength={2000} onChange={(text) => update({ text })} />
          <StepPhotos ids={row.mediaIds || []} onRemove={(at) => update({ mediaIds: row.mediaIds.filter((_, i) => i !== at) })} />
          <PhotoDrop label="Ajouter des photos" disabled={(row.mediaIds || []).length >= MAX_PHOTOS} onAdd={addPhotos(names.current[index])} />
        </Box>
      )}
    />
  );
}
