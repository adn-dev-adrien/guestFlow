/**
 * MediaDialog — choose a photo of the studio's library, or send a new one (rule 48: photos come from the studio;
 * JPG / PNG / WEBP, 10 Mo at most, stored at 1600 / 800 / 400 px). A photo narrower than 1 200 px is flagged, and
 * the expected ratio is recalled (§6.3: hero 4:5 / 16:9, product 1:1, page cover 3:2).
 *
 * The library and the upload come from the screen (`MediaContext`: the photos GuestFlow sent with it, and `upload(file)` — the `upload` operation of the
 * subject's media field, rule 8); the dialog calls no address of its own.
 *
 * The list may hold videos too: only photos are offered here.
 *
 * Props: `open`, `onClose`, `onPick(media)`, `ratio` (« 3:2 »), `selectedId`, `onPickMany(medias)` (instead of `onPick`: several files may be sent at once).
 */
import { createContext, useContext, useRef } from 'react';
import {
  Alert, Box, Button, ButtonBase, CircularProgress, Typography,
} from '@mui/material';
import UploadIcon from '@mui/icons-material/Upload';
import FormDialog from '@guestflow/components/FormDialog';
import EmptyState from '@guestflow/components/EmptyState';
import UploadStatus from './UploadStatus';
import { useUploads } from '../hooks/useUploads';
import { PHOTO_ACCEPT } from '../utils/media';

export const MIN_WIDTH = 1200;

/** `{ library: [media], upload(file) → media, uploadVideo(file) → { video, posterId } }` — provided by the screen that holds the media. */
export const MediaContext = createContext({ library: [], upload: null, uploadVideo: null });

/** A photo's small copy; a video's poster, or null without one. */
export function thumbOf(media) {
  if (!media) return null;
  if (media.kind === 'video') return thumbOf(media.poster);
  return (media.sizes && (media.sizes[400] || media.sizes['400'])) || media.url;
}

export default function MediaDialog({ open, onClose, onPick, onPickMany, ratio, selectedId }) {
  const { library } = useContext(MediaContext);
  const photos = library.filter((m) => m.kind !== 'video');
  const input = useRef(null);
  const many = Boolean(onPickMany);
  const pick = (medias) => (many ? onPickMany(medias) : onPick(medias[0]));
  const { send, progress, errors } = useUploads(pick);
  const busy = Boolean(progress);

  const upload = async (files) => {
    await send(files);
    if (input.current) input.current.value = '';
  };

  // Open until the photos are in: closed earlier, they would land in an editor that has moved on.
  return (
    <FormDialog open={open} onClose={busy ? undefined : onClose} title="Choisir une photo" hideSubmit cancelLabel="Fermer" maxWidth="md">
      <Box sx={{ display: 'grid', gap: 2 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
          <Button variant="outlined" startIcon={busy ? <CircularProgress size={16} /> : <UploadIcon />} disabled={busy} onClick={() => input.current && input.current.click()} sx={{ minHeight: 44 }}>
            {many ? 'Envoyer des photos' : 'Envoyer une photo'}
          </Button>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            JPG, PNG ou WEBP, 10 Mo au plus.{ratio ? ` Format attendu : ${ratio}.` : ''} Au moins {MIN_WIDTH.toLocaleString('fr-FR')} px de large.
          </Typography>
          <input ref={input} type="file" accept={PHOTO_ACCEPT} multiple={many} hidden onChange={(e) => upload(e.target.files)} />
        </Box>
        <UploadStatus progress={progress} errors={errors} />
        {!photos.length ? <EmptyState message="Aucune photo pour l’instant." /> : null}
        {photos.length ? (
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}>
            {photos.map((m) => (
              <ButtonBase
                key={m.id}
                onClick={() => pick([m])}
                aria-label={`${m.altFr || 'Photo sans texte alternatif'}${m.width < MIN_WIDTH ? ', moins de 1 200 px de large' : ''}`}
                aria-pressed={m.id === selectedId}
                sx={{
                  display: 'block', borderRadius: 2, overflow: 'hidden', border: 2, borderColor: m.id === selectedId ? 'primary.main' : 'transparent', textAlign: 'left',
                }}
              >
                <Box component="img" src={thumbOf(m)} alt="" sx={{ width: '100%', aspectRatio: '1', objectFit: 'cover', display: 'block' }} />
                <Typography variant="caption" noWrap sx={{ display: 'block', px: 0.75, py: 0.5 }}>{m.altFr || `${m.width} × ${m.height}`}</Typography>
              </ButtonBase>
            ))}
          </Box>
        ) : null}
        {photos.some((m) => m.width < MIN_WIDTH) ? (
          <Alert severity="info">Les photos de moins de 1 200 px de large paraîtront floues sur une tablette.</Alert>
        ) : null}
      </Box>
    </FormDialog>
  );
}
