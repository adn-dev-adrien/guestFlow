/** `beforeAfter` (specs/guest-app/guest-app-estate-map.md rule 14): the two photos the guest compares, and a caption. */
import { Box } from '@mui/material';
import MediaPicker from '../MediaPicker';
import BilingualField from '../BilingualField';

export default function BeforeAfterEditor({ data, onChange }) {
  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
        <MediaPicker label="Avant" mediaId={data.beforeId || null} removable={false} onChange={(beforeId) => onChange({ ...data, beforeId })} />
        <MediaPicker label="Après" mediaId={data.afterId || null} removable={false} onChange={(afterId) => onChange({ ...data, afterId })} />
      </Box>
      <BilingualField label="Légende (facultatif)" value={data.caption} maxLength={240} onChange={(caption) => onChange({ ...data, caption })} />
    </Box>
  );
}
