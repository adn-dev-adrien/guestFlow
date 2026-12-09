/**
 * `demoLink` (rule 7): the one link that opens the guest app on a fictitious stay, with its QR, « Copier le lien », « Ouvrir » and « Régénérer le lien » (after a
 * confirmation: the old link and every session opened from it stop at once). The value is `{ url, qrDataUri }`, or `null` while the app has no address (`props.unavailable`
 * says why); « Régénérer » is the operation `regenerate`. Every word is `field.props`.
 */
import { useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';

export default function DemoLinkField({ field, value, ctx }) {
  const { props } = field;
  const [link, setLink] = useState(value);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const copy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(link.url);
      setNotice(props.notices.copied);
    } catch {
      setError(props.notices.copyFailed);
    }
  };
  const regenerate = async () => {
    setConfirming(false);
    setError(null);
    try {
      const result = await ctx.op(field.key, 'regenerate');
      setLink(result.value);
      setNotice(result.message || props.notices.regenerated);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      {error ? <ErrorAlert message={error} /> : null}
      {notice ? <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert> : null}
      {link ? (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'auto 1fr' }, alignItems: 'center' }}>
          <Box component="img" src={link.qrDataUri} alt={props.qrAlt} sx={{ width: 160, height: 160, justifySelf: { xs: 'center', sm: 'start' } }} />
          <Box sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
            <Typography variant="body2" sx={{ wordBreak: 'break-all', color: 'text.secondary' }}>{link.url}</Typography>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <Button variant="outlined" startIcon={<ContentCopyIcon />} onClick={copy} sx={{ minHeight: 44 }}>{props.copyLabel}</Button>
              <Button variant="outlined" startIcon={<OpenInNewIcon />} component="a" href={link.url} target="_blank" rel="noopener noreferrer" sx={{ minHeight: 44 }}>{props.openLabel}</Button>
              <Button variant="outlined" color="error" startIcon={<AutorenewIcon />} onClick={() => setConfirming(true)} sx={{ minHeight: 44 }}>{props.regenerateLabel}</Button>
            </Box>
          </Box>
        </Box>
      ) : <ErrorAlert message={props.unavailable} />}
      <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} onConfirm={regenerate} title={props.confirm.title} message={props.confirm.message} confirmLabel={props.confirm.confirmLabel} />
    </>
  );
}
