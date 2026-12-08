/**
 * `posters` (rule 7): each lodging's QR code — « Imprimer l'affiche (PDF) » (the A4 poster of its current code) and « Régénérer » (after a confirmation: the printed
 * posters stop working at once; operation `regenerate`). A lodging out of the app has no QR and says so. The value is `[{ id, name, enabled, title, description, posterUrl }]`;
 * the words and the confirmation (`{name}` filled) are `field.props`.
 */
import { useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';
import StatusBadge from '@guestflow/components/StatusBadge';

const fill = (text, name) => String(text || '').replace('{name}', name);

export default function PostersField({ field, value, ctx }) {
  const { props } = field;
  const [items, setItems] = useState(value || []);
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const regenerate = async () => {
    const item = pending;
    setPending(null);
    setError(null);
    setNotice(null);
    try {
      const result = await ctx.op(field.key, 'regenerate', { id: item.id });
      setItems(result.value);
      setNotice(result.message);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      {error ? <ErrorAlert message={error} /> : null}
      {notice ? <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert> : null}
      {items.map((item) => (
        <Box key={item.id} sx={{ display: 'grid', gap: 1 }}>
          <Typography component="h3" sx={{ fontWeight: 600 }}>{item.title}</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>{item.description}</Typography>
          {item.enabled ? (
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button variant="outlined" startIcon={<PrintOutlinedIcon />} component="a" href={item.posterUrl || undefined} disabled={!item.posterUrl} sx={{ minHeight: 44 }}>{props.printLabel}</Button>
              <Button variant="outlined" color="error" startIcon={<AutorenewIcon />} onClick={() => setPending(item)} sx={{ minHeight: 44 }}>{props.regenerateLabel}</Button>
              {props.hostMissing ? <StatusBadge status="warning" label={props.hostMissing} /> : null}
            </Box>
          ) : <StatusBadge status="neutral" label={props.outLabel} />}
        </Box>
      ))}
      <ConfirmDialog
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        onConfirm={regenerate}
        title={pending ? fill(props.confirm.title, pending.name) : ''}
        message={props.confirm.message}
        confirmLabel={props.confirm.confirmLabel}
      />
    </>
  );
}
