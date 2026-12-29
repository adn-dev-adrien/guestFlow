/**
 * PhotoDrop — several photos at once (specs/guest-app/guest-app-estate-map.md rule 21): dropped on the zone, or picked through the
 * photo dialog (files of the device or photos of the library).
 *
 * Props: `label`, `onAdd(medias)`, `disabled`.
 */
import { useState } from 'react';
import { Box, Button } from '@mui/material';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import MediaDialog from './MediaDialog';
import UploadStatus from './UploadStatus';
import { useUploads } from '../hooks/useUploads';

export default function PhotoDrop({ label, onAdd, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const { send, progress, errors } = useUploads(onAdd);
  const drop = (event) => {
    event.preventDefault();
    setOver(false);
    if (!disabled && !progress) send(event.dataTransfer.files);
  };
  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      <Box
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        sx={{ border: 1, borderStyle: 'dashed', borderColor: over ? 'primary.main' : 'divider', bgcolor: over ? 'action.hover' : undefined, borderRadius: 1, p: 1, display: 'grid' }}
      >
        <Button startIcon={<AddPhotoAlternateOutlinedIcon />} disabled={disabled || Boolean(progress)} onClick={() => setOpen(true)} sx={{ minHeight: 44 }}>{label}</Button>
      </Box>
      <UploadStatus progress={progress} errors={errors} />
      <MediaDialog open={open} onClose={() => setOpen(false)} onPickMany={(medias) => { setOpen(false); onAdd(medias); }} />
    </Box>
  );
}
