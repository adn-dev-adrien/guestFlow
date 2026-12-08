/**
 * `mediaLibrary` (rule 7): every photo sent, at the sizes the server stored, with its alternative text in FR and EN (what a screen reader says to a guest) and
 * « Enregistrer » per photo (operation `saveAlt`); a photo narrower than `props.minWidth` is flagged. « Envoyer une photo » (operation `upload`) is the page bar's.
 * Words and limits are `field.props`.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, CircularProgress, Paper, Typography,
} from '@mui/material';
import UploadIcon from '@mui/icons-material/Upload';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import EmptyState from '@guestflow/components/EmptyState';
import StatusBadge from '@guestflow/components/StatusBadge';
import BilingualField from '../BilingualField';
import { thumbOf } from '../MediaDialog';

function MediaCard({ media, props, onSave }) {
  const [alt, setAlt] = useState({ fr: media.altFr || '', en: media.altEn || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dirty = alt.fr !== (media.altFr || '') || alt.en !== (media.altEn || '');
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(media.id, alt);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Paper variant="outlined" sx={{ overflow: 'hidden', display: 'grid' }}>
      <Box component="img" src={thumbOf(media)} alt={media.altFr || ''} sx={{ width: '100%', aspectRatio: '3 / 2', objectFit: 'cover', display: 'block' }} />
      <Box sx={{ p: 1.5, display: 'grid', gap: 1 }}>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{media.width} × {media.height} px</Typography>
          {media.width < props.minWidth ? <StatusBadge status="warning" label={props.minWidthWarning} /> : null}
        </Box>
        {error ? <ErrorAlert message={error} /> : null}
        <BilingualField label={props.altLabel} value={alt} maxLength={props.maxAltLength} onChange={setAlt} />
        <Box>
          <Button variant="outlined" disabled={!dirty || busy} onClick={save} sx={{ minHeight: 44 }}>Enregistrer</Button>
        </Box>
      </Box>
    </Paper>
  );
}

export default function MediaLibraryField({ field, value, ctx }) {
  const { props } = field;
  const [library, setLibrary] = useState(value || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const input = useRef(null);
  const { setBarActions } = ctx;

  useEffect(() => {
    setBarActions('upload', [{
      icon: busy ? <CircularProgress size={18} /> : <UploadIcon />, tooltip: props.uploadLabel, label: props.uploadLabel, onClick: () => input.current && input.current.click(), color: 'info', disabled: busy,
    }]);
    return () => setBarActions('upload', []);
  }, [busy, props.uploadLabel, setBarActions]);

  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const created = await ctx.uploadMedia(file);
      setLibrary((list) => [created, ...list.filter((m) => m.id !== created.id)]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const saveAlt = async (id, alt) => {
    const { media } = await ctx.op(field.key, 'saveAlt', { id, altFr: alt.fr, altEn: alt.en });
    setLibrary((list) => list.map((m) => (m.id === media.id ? media : m)));
  };

  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => upload(e.target.files && e.target.files[0])} />
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>{props.help}</Typography>
      {error ? <ErrorAlert message={error} /> : null}
      {!library.length ? <EmptyState message={props.emptyMessage} actionLabel={props.uploadLabel} onAction={() => input.current && input.current.click()} /> : (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {library.map((m) => <MediaCard key={m.id} media={m} props={props} onSave={saveAlt} />)}
        </Box>
      )}
    </>
  );
}
