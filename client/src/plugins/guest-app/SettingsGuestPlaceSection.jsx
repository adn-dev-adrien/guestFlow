/**
 * SettingsGuestPlaceSection — « Venir au domaine » and « Contacts des clients » on the plugin page « Application clients »
 * (specs/settings/settings-fewer-fields.md rule 6). Only this plugin reads the name of the route and the list of contacts;
 * both stay stored with the establishment, so they are read and written through the core settings (`company.arrivalName`,
 * `company.guestContacts`), the server judging them. The GPS position and the Google identifier stay in Établissement:
 * calendar invitations and the review link read them with or without this plugin.
 *
 * Like the other cards with a draft, it has no Save of its own: the page's bar saves it through the ref.
 *
 * Props:
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   isDirty(), save(), reset()
 */
import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { Card, CardContent, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import HelpedTextField from '../../components/HelpedTextField';
import { settingsApi } from '../../services/settingsApi';
import SettingsGuestContactsSection from './SettingsGuestContactsSection';

const EMPTY = { arrivalName: '', guestContacts: [] };

function SettingsGuestPlaceSection({ onDirtyChange }, ref) {
  const [saved, setSaved] = useState(EMPTY);
  const [draft, setDraft] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [loaded, setLoaded] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const shape = (settings) => {
    const company = (settings && settings.company) || {};
    return { arrivalName: company.arrivalName || '', guestContacts: company.guestContacts || [] };
  };

  useEffect(() => {
    let mounted = true;
    settingsApi.getSettings()
      .then((settings) => {
        if (!mounted) return;
        setSaved(shape(settings));
        setDraft(shape(settings));
        setLoaded(true);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => { if (onDirtyChange) onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  useImperativeHandle(ref, () => ({
    isDirty: () => dirty,
    async save() {
      if (!dirty) return;
      const changed = {};
      Object.keys(draft).forEach((key) => { if (JSON.stringify(draft[key]) !== JSON.stringify(saved[key])) changed[key] = draft[key]; });
      try {
        const updated = await settingsApi.updateSettings({ company: changed });
        setSaved(shape(updated));
        setDraft(shape(updated));
        setErrors({});
      } catch (err) {
        setErrors((err && err.errors) || {});
        throw err;
      }
    },
    reset: () => {
      setDraft(saved);
      setErrors({});
    },
  }));

  const set = (key, value) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key && !k.startsWith(`${key}.`))));
  };

  return (
    <>
      <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
        <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
          <Stack spacing={2}>
            <div>
              <Typography variant="sectionHeader">Venir au domaine</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                L’itinéraire proposé aux clients dans l’application. La position GPS se règle dans{' '}
                <Link component={RouterLink} to="/settings/etablissement">Établissement</Link>.
              </Typography>
            </div>
            <HelpedTextField
              label="Nom dans la navigation"
              value={draft.arrivalName}
              onChange={(value) => set('arrivalName', value)}
              helperText="Tel qu’il apparaît dans Google Maps."
              error={errors.arrivalName}
              disabled={!loaded}
            />
          </Stack>
        </CardContent>
      </Card>
      <SettingsGuestContactsSection
        values={draft}
        errors={errors}
        onChange={set}
        disabled={!loaded}
      />
    </>
  );
}

export default forwardRef(SettingsGuestPlaceSection);
