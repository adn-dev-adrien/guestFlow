/**
 * UpdatesPanel — « Mises à jour », one line per component with its action (specs/plugins/plugin-updates-signalled.md
 * rules 2, 3, 14), on `SidePanel`. Lines, order and words come from the server. Stays mounted while closed: it owns the
 * restart screen.
 *
 * Props:
 *   open     boolean
 *   onClose  () => void
 *   updates  GET /api/system/updates, or null while unread
 *   reload   () => Promise   reads it again
 *   onReload?, pollMs?, restartTimeoutMs?  tests only (usePluginUpdate)
 */
import React, { useEffect, useState } from 'react';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import SidePanel from './SidePanel';
import UpdateDialog from './UpdateDialog';
import UpdateActions from './UpdateActions';
import { useToast } from './DialogProvider';
import useAppUpdate from '../hooks/useAppUpdate';
import { useAuth } from '../hooks/useAuth';
import usePluginUpdate from '../hooks/usePluginUpdate';
import { announceUpdate } from '../hooks/useUpdatedToast';

const ALL = '*';
const target = (item) => ({ id: item.id, name: item.name, version: item.to });

export default function UpdatesPanel({ open, onClose, updates, reload, ...restart }) {
  const { info, start, starting, error: coreError, refresh: readVersion } = useAppUpdate();
  const { refresh } = useAuth();
  const toast = useToast();
  const plugins = usePluginUpdate(restart);
  const [busy, setBusy] = useState(null);
  const [errors, setErrors] = useState({});
  const [dialogOpen, setDialogOpen] = useState(false);
  const items = (updates && updates.items) || [];
  // The panel stays mounted: GuestFlow's dialog must offer the version its line names.
  useEffect(() => { if (open) readVersion(); }, [open, readVersion]);

  const run = async (targets, key) => {
    setBusy(key);
    setErrors({});
    try {
      const outcome = await plugins.update(targets, { all: key === ALL });
      // The restart screen is drawn in the top bar, under an open panel.
      if (outcome === 'restarting') onClose();
      if (outcome === 'done') {
        await Promise.all([reload(), refresh()]);
        await announceUpdate(targets, toast);
      }
    } catch (e) {
      setErrors({ [key]: e.message || 'La mise à jour a échoué.' });
      // Already updated from another tab: the line leaves (edge case).
      reload();
    } finally {
      setBusy(null);
    }
  };

  const refusalOf = (item) => (item.kind === 'core' ? coreError : errors[item.id]);
  const spinner = <CircularProgress size={18} color="inherit" />;
  const button = { variant: 'outlined', disabled: busy !== null, sx: { minHeight: 44, whiteSpace: 'nowrap' } };
  const actionOf = (item) => {
    if (item.kind === 'core') {
      return <Button {...button} disabled={busy !== null || !(info && info.latest)} onClick={() => setDialogOpen(true)}>Voir et installer</Button>;
    }
    if (item.kind === 'connector') {
      return item.url ? <Button {...button} href={item.url} target="_blank" rel="noopener noreferrer">Ouvrir WordPress</Button> : null;
    }
    return (
      <Button {...button} aria-label={`Mettre à jour ${item.name}`} onClick={() => run([target(item)], item.id)}>
        {busy === item.id ? spinner : 'Mettre à jour'}
      </Button>
    );
  };

  const all = updates && updates.canUpdateAll ? (
    <Box sx={{ px: 2.5, pt: 1.5, pb: 'calc(12px + env(safe-area-inset-bottom, 0px))', borderTop: 1, borderColor: 'divider' }}>
      {errors[ALL] && <Typography role="alert" variant="body2" color="error" sx={{ mb: 1, fontWeight: 600 }}>{errors[ALL]}</Typography>}
      <Button
        fullWidth
        variant="contained"
        disabled={busy !== null}
        onClick={() => run(items.filter((i) => i.kind === 'plugin').map(target), ALL)}
        sx={{ minHeight: 44 }}
      >
        {busy === ALL ? spinner : 'Mettre à jour les plugins'}
      </Button>
    </Box>
  ) : null;

  return (
    <>
      <SidePanel open={open} onClose={onClose} title="Mises à jour" footer={all}>
        {updates && items.length === 0 && <Typography color="text.secondary" sx={{ py: 2 }}>Tout est à jour.</Typography>}
        <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
          {items.map((item) => (
            <Box
              component="li"
              key={`${item.kind}:${item.id}`}
              sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, py: 1.5, borderBottom: 1, borderColor: 'divider' }}
            >
              <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 190px' }, minWidth: 0 }}>
                <Typography component="h3" variant="subsectionHeader" sx={{ overflowWrap: 'anywhere' }}>{item.name}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{`${item.from} → ${item.to}`}</Typography>
              </Box>
              <UpdateActions
                name={item.name}
                notes={item.kind === 'core' ? undefined : item.notes}
                newsSx={{ ml: 'auto' }}
                action={<Box sx={{ ml: item.kind === 'core' ? 'auto' : 0 }}>{actionOf(item)}</Box>}
              />
              {item.hint && <Typography variant="body2" color="text.secondary" sx={{ flexBasis: '100%' }}>{item.hint}</Typography>}
              {refusalOf(item) && <Typography role="alert" variant="body2" color="error" sx={{ flexBasis: '100%', fontWeight: 600 }}>{refusalOf(item)}</Typography>}
            </Box>
          ))}
        </Box>
      </SidePanel>
      {info && info.latest && (
        <UpdateDialog
          open={dialogOpen}
          info={info}
          starting={starting}
          onClose={() => setDialogOpen(false)}
          onConfirm={async () => {
            // A refusal is said on GuestFlow's line, behind the dialog.
            const started = await start(info.latest);
            setDialogOpen(false);
            if (started) onClose();
          }}
        />
      )}
      {plugins.overlay}
    </>
  );
}
