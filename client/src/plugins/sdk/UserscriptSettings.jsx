/**
 * UserscriptSettings — the secret / install / regenerate block of a plugin whose userscript hands a platform page to
 * GuestFlow (specs/platforms/airbnb-contact-userscript.md §4.3, taken out of the Booking card): « Créer le secret » until
 * one exists, then the install link of the script and the secret regeneration. Every control acts at once.
 * Everything the plugin owns is handed in, so the block needs no SDK import and no provider of its own.
 *
 * Props:
 *   intro           string   what the script does, one or two sentences
 *   scriptUrl       string   the install link
 *   initialKeySet   boolean  whether a secret already exists
 *   api             { createSecret(), regenerateSecret() }  promises
 *   confirm         (options) => Promise<boolean>  the app's confirmation dialog
 */
import React, { useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';

export default function UserscriptSettings({ intro, scriptUrl, initialKeySet, api, confirm }) {
  const [keySet, setKeySet] = useState(Boolean(initialKeySet));
  const [status, setStatus] = useState('');

  // The secret exists only once asked for: a GET never creates it.
  const createSecret = async () => {
    try {
      await api.createSecret();
      setKeySet(true);
      setStatus('Secret créé. Installer le script.');
    } catch (err) {
      setStatus(err.message || 'Échec');
    }
  };

  const regenerate = async () => {
    const ok = await confirm({
      title: 'Régénérer le secret',
      message: 'Les scripts déjà installés cesseront de fonctionner : il faudra réinstaller le nouveau.',
      confirmLabel: 'Régénérer',
      confirmColor: 'primary',
    });
    if (!ok) return;
    try {
      await api.regenerateSecret();
      setStatus('Secret régénéré. Réinstaller le script.');
    } catch (err) {
      setStatus(err.message || 'Échec');
    }
  };

  return (
    <>
      <Box>
        <Typography variant="subsectionHeader" component="h3">Script du navigateur</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{intro}</Typography>
      </Box>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
        {keySet ? (
          <>
            <Button variant="contained" component="a" href={scriptUrl} target="_blank" rel="noopener noreferrer" sx={{ minHeight: 44 }}>
              Installer le script
            </Button>
            <Button variant="outlined" onClick={regenerate} sx={{ minHeight: 44 }}>
              Régénérer le secret
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={createSecret} sx={{ minHeight: 44 }}>
            Créer le secret
          </Button>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {status || 'Nécessite Tampermonkey, Violentmonkey ou Userscripts (Safari).'}
        </Typography>
      </Stack>
    </>
  );
}
