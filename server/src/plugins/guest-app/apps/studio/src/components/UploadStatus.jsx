/** The progress of `useUploads` and the files it could not send. */
import { Box, LinearProgress, Typography } from '@mui/material';
import ErrorAlert from '@guestflow/components/ErrorAlert';

export default function UploadStatus({ progress, errors }) {
  return (
    <>
      {progress ? (
        <Box role="status">
          <Typography variant="caption" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>Envoi {progress.done + 1} / {progress.total}</Typography>
          <LinearProgress variant="determinate" value={(progress.done / progress.total) * 100} aria-label="Envoi des photos" />
        </Box>
      ) : null}
      {errors.map((message) => <ErrorAlert key={message} message={message} />)}
    </>
  );
}
