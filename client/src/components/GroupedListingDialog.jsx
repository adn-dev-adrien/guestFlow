/**
 * GroupedListingDialog — create / edit a grouped listing (specs/platforms/grouped-platform-listings.md rules 1, 5, 6): name, properties
 * (checkboxes with each capacity), lead among the checked ones (the largest by default). The capacity line is a hint from the
 * properties' own maxGuests; the stored capacity is the server's. Every server refusal is drawn on its field.
 *
 * Props: open, listing (null to create; the server's listing to edit), onClose, onSaved
 */
import React, { useEffect, useState } from 'react';
import { Alert, Box, Checkbox, FormControlLabel, FormHelperText, MenuItem, TextField, Typography } from '@mui/material';
import FormDialog from './FormDialog';
import { catalogueApi } from '../services/catalogueApi';
import { calendarApi } from '../services/calendarApi';

const FIELD_OF = {
  LISTING_NAME_INVALID: 'name',
  LISTING_NAME_TAKEN: 'name',
  LISTING_TOO_FEW_PROPERTIES: 'properties',
  LISTING_PROPERTY_UNKNOWN: 'properties',
  LISTING_LEAD_NOT_MEMBER: 'lead',
  LISTING_HAS_UPCOMING_STAYS: 'properties',
};
const MESSAGES = {
  LISTING_NAME_INVALID: 'Un nom de 80 caractères au plus est requis.',
  LISTING_NAME_TAKEN: 'Une annonce porte déjà ce nom.',
  LISTING_TOO_FEW_PROPERTIES: 'Une annonce groupée réunit au moins deux logements.',
  LISTING_PROPERTY_UNKNOWN: 'Un des logements n’existe plus.',
  LISTING_LEAD_NOT_MEMBER: 'Le logement principal doit faire partie de l’annonce.',
  LISTING_HAS_UPCOMING_STAYS: 'Des séjours à venir viennent de cette annonce : ses logements ne peuvent plus changer.',
};

const largest = (props, ids) => ids.reduce((best, id) => {
  const p = props.find((x) => x.id === id);
  const b = props.find((x) => x.id === best);
  return !b || (p && (p.maxGuests || 0) > (b.maxGuests || 0)) ? id : best;
}, null);

export default function GroupedListingDialog({ open, listing, onClose, onSaved }) {
  const [properties, setProperties] = useState([]);
  const [name, setName] = useState(listing ? listing.name : '');
  const [ids, setIds] = useState(listing ? listing.properties.map((p) => p.id) : []);
  const [lead, setLead] = useState(listing ? listing.leadPropertyId : null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    catalogueApi.getProperties().then((r) => setProperties(Array.isArray(r) ? r : (r.properties || []))).catch(() => setProperties([]));
  }, []);

  const toggle = (id) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    setIds(next);
    setErrors((e) => ({ ...e, properties: '', lead: '' }));
    if (!next.includes(lead)) setLead(largest(properties, next));
  };

  const hint = ids.reduce((t, id) => t + ((properties.find((p) => p.id === id) || {}).maxGuests || 0), 0);

  const submit = async () => {
    setBusy(true);
    setErrors({});
    const body = { name: name.trim(), leadPropertyId: lead, propertyIds: ids };
    try {
      if (listing) await calendarApi.updateIcalListing(listing.id, body);
      else await calendarApi.createIcalListing(body);
      await onSaved();
    } catch (err) {
      const code = err && (err.code || err.error);
      const field = FIELD_OF[code] || 'form';
      setErrors({ [field]: (err && err.message && err.message !== code ? err.message : MESSAGES[code]) || 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={listing ? 'Modifier l’annonce groupée' : 'Nouvelle annonce groupée'}
      onSubmit={submit}
      submitBusy={busy}
      submitDisabled={!name.trim()}
    >
      {errors.form && <Alert severity="error" sx={{ mb: 2 }}>{errors.form}</Alert>}
      <TextField
        fullWidth
        autoFocus
        label="Nom"
        value={name}
        onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: '' })); }}
        error={Boolean(errors.name)}
        helperText={errors.name || ' '}
        slotProps={{ htmlInput: { maxLength: 80 } }}
        sx={{ mt: 1 }}
      />
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mt: 1 }}>Logements</Typography>
      <Box role="group" aria-label="Logements" sx={{ display: 'flex', flexDirection: 'column' }}>
        {properties.map((p) => (
          <FormControlLabel
            key={p.id}
            sx={{ minHeight: 44 }}
            control={<Checkbox checked={ids.includes(p.id)} onChange={() => toggle(p.id)} />}
            label={`${p.name} · ${p.maxGuests || 0} pers.`}
          />
        ))}
      </Box>
      {errors.properties && <FormHelperText error role="alert">{errors.properties}</FormHelperText>}
      <TextField
        select
        fullWidth
        label="Logement principal"
        value={ids.includes(lead) ? lead : ''}
        onChange={(e) => { setLead(e.target.value); setErrors((x) => ({ ...x, lead: '' })); }}
        error={Boolean(errors.lead)}
        helperText={errors.lead || 'Il porte les fiches des séjours de l’annonce.'}
        sx={{ mt: 2 }}
      >
        {ids.map((id) => <MenuItem key={id} value={id}>{(properties.find((p) => p.id === id) || {}).name}</MenuItem>)}
      </TextField>
      {ids.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Capacité de l’annonce : {hint} personnes (pour information).</Typography>}
    </FormDialog>
  );
}
