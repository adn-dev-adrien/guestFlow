/** `media` (rule 7): one photo of the library — `MediaPicker` with the expected `props.ratio`; the value is the media id or `null`. */
import { Typography } from '@mui/material';
import MediaPicker from '../MediaPicker';

export default function MediaField({ field, value, onChange, error }) {
  const { props = {} } = field;
  return (
    <>
      <MediaPicker
        label={field.label}
        mediaId={value || null}
        onChange={onChange}
        ratio={props.ratio || undefined}
        helperText={field.help || undefined}
        removable={props.removable !== false}
        emptyLabel={props.emptyLabel}
      />
      {error ? <Typography variant="caption" color="error">{error}</Typography> : null}
    </>
  );
}
