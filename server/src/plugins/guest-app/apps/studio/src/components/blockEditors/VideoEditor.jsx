/**
 * `video` (specs/guest-app/guest-app-estate-map.md rules 14, 25, 26): one video of the library or a new one, its poster (taken from
 * its first second, replaceable by a photo) and a caption.
 */
import { useContext, useRef, useState } from 'react';
import {
  Box, Button, LinearProgress, MenuItem, TextField, Typography,
} from '@mui/material';
import UploadIcon from '@mui/icons-material/Upload';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import MediaPicker from '../MediaPicker';
import BilingualField from '../BilingualField';
import { MediaContext, thumbOf } from '../MediaDialog';

export default function VideoEditor({ data, onChange }) {
  const { library, uploadVideo } = useContext(MediaContext);
  const videos = library.filter((m) => m.kind === 'video');
  const current = videos.find((m) => m.id === data.mediaId) || null;
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const latest = useRef(data);
  latest.current = data;

  const send = async (file) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const { video, posterId } = await uploadVideo(file);
      onChange({ ...latest.current, mediaId: video.id, posterId });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const choose = (id) => onChange({ ...data, mediaId: id, posterId: null });

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      {current ? <Box component="video" src={current.url} poster={thumbOf(current) || undefined} controls preload="metadata" aria-label="Vidéo choisie" sx={{ width: '100%', maxHeight: 220, bgcolor: 'common.black', borderRadius: 1 }} /> : null}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="outlined" startIcon={<UploadIcon />} disabled={busy} onClick={() => input.current && input.current.click()} sx={{ minHeight: 44 }}>Envoyer une vidéo</Button>
        {videos.length ? (
          <TextField select label="Vidéo" value={current ? current.id : ''} onChange={(e) => choose(e.target.value)} sx={{ minWidth: 200 }}>
            {videos.map((v, i) => <MenuItem key={v.id} value={v.id}>{v.altFr || `Vidéo ${videos.length - i}`}</MenuItem>)}
          </TextField>
        ) : null}
      </Box>
      <input ref={input} type="file" accept="video/mp4,video/quicktime" hidden onChange={(e) => send(e.target.files && e.target.files[0])} />
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>MP4 ou MOV en H.264, 100 Mo au plus.</Typography>
      {busy ? <LinearProgress aria-label="Envoi de la vidéo" /> : null}
      {error ? <ErrorAlert message={error} /> : null}
      <MediaPicker label="Affiche" mediaId={data.posterId || (current && current.posterMediaId) || null} removable={Boolean(data.posterId)} emptyLabel="Aucune affiche" onChange={(posterId) => onChange({ ...data, posterId })} />
      <BilingualField label="Légende (facultatif)" value={data.caption} maxLength={240} onChange={(caption) => onChange({ ...data, caption })} />
    </Box>
  );
}
