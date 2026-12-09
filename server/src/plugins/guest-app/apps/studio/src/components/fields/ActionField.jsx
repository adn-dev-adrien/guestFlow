/** `action` (rule 13): a button under its field; the click posts `…/actions/:key` and the answer (a fresh screen, a message) is `ctx.runAction`'s. */
import { Button, CircularProgress } from '@mui/material';
import { ActionIcon } from '../StudioIcon';

export default function ActionField({ field, ctx }) {
  const busy = ctx.actionBusy === field.key;
  return (
    <Button
      variant="outlined"
      startIcon={busy ? <CircularProgress size={16} /> : <ActionIcon name={field.icon} />}
      disabled={Boolean(field.disabled) || busy}
      onClick={() => ctx.runAction(field.key)}
      sx={{ minHeight: 44 }}
    >
      {field.label}
    </Button>
  );
}
