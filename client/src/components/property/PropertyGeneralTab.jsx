/**
 * PropertyGeneralTab — « Général » tab of the property page (specs/settings/settings-rationalization.md
 * rule 21): name + article, photo, capacity, beds, check-in / latest check-in / check-out times, cleaning time.
 *
 * Props:
 *   property, form, errors ({ field: message }), updateField(field, value), onZeroFocus(event)
 *   isNew, photoFile, photoValidationError, onPhotoChange(event),
 *   articleLabels ([{ value, label }] — the articles as the emails write them, from the server),
 *   articleCertain (the server reads the article in the name: the select is not asked, settings-fewer-fields rule 17),
 *   photoFormatsText, timeOptions (string[])
 */
import React from 'react';
import {
  Box, Button, Card, CardContent, FormControl, FormHelperText, InputLabel, MenuItem, Select, TextField, Typography,
} from '@mui/material';
import UploadIcon from '@mui/icons-material/Upload';

export default function PropertyGeneralTab({
  property, form, errors = {}, updateField, onZeroFocus, isNew,
  photoFile, photoValidationError, onPhotoChange, articleLabels = [], articleCertain = false, photoFormatsText, timeOptions,
}) {
  const number = (field, label, helperText, inputProps = { min: 0 }) => (
    <TextField
      label={label}
      type="number"
      value={form[field] ?? 0}
      onChange={(e) => updateField(field, e.target.value)}
      onFocus={onZeroFocus}
      fullWidth
      size="small"
      error={Boolean(errors[field])}
      helperText={errors[field] || helperText}
      slotProps={{ htmlInput: inputProps }}
    />
  );
  const typedArticle = form.nameArticle || '';
  const options = articleLabels.length ? articleLabels : (typedArticle ? [{ value: typedArticle, label: typedArticle }] : []);
  // Rule 30 — a name that holds its own article is offered that one only: it is the article.
  const article = articleLabels.length === 1 ? articleLabels[0].value : typedArticle;
  const preview = String(form.name || '').trim() ? (options.find((o) => o.value === article) || {}).label : '';

  return (
    <>
      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Typography variant="sectionHeader" gutterBottom sx={{ display: 'block' }}>Identité</Typography>
          <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' }, alignItems: 'flex-start', mb: 2 }}>
            <TextField
              label="Nom du logement"
              value={form.name || ''}
              onChange={(e) => updateField('name', e.target.value)}
              fullWidth
              size="small"
              autoFocus={isNew}
              error={Boolean(errors.name)}
              helperText={errors.name || (articleCertain && preview ? `Dans les e-mails : « votre séjour ${preview} ».` : '')}
            />
            {!articleCertain && (
              <TextField
                select
                label="Article du nom (e-mails clients)"
                value={options.some((o) => o.value === article) ? article : ''}
                onChange={(e) => updateField('nameArticle', e.target.value)}
                size="small"
                fullWidth
                helperText={preview ? `Aperçu : « votre séjour ${preview} »` : (article ? 'Utilisé pour « votre séjour … » dans les e-mails clients.' : 'À choisir pour les e-mails clients.')}
              >
                {options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
              </TextField>
            )}
          </Box>
          {property.photo && <Box component="img" src={property.photo} alt={property.name} sx={{ width: '100%', maxHeight: 200, objectFit: 'cover', borderRadius: 2, mb: 2 }} />}
          <Button variant="outlined" component="label" startIcon={<UploadIcon />}>
            {property.photo ? 'Changer la photo' : 'Ajouter une photo'}
            <input type="file" hidden accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" onChange={onPhotoChange} />
          </Button>
          {photoFile && <Typography variant="body2" sx={{ mt: 1 }}>{photoFile.name}</Typography>}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>{photoFormatsText}</Typography>
          {photoValidationError && <Typography variant="body2" color="error" sx={{ mt: 0.75 }}>{photoValidationError}</Typography>}
        </CardContent>
      </Card>

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Typography variant="sectionHeader" gutterBottom sx={{ display: 'block' }}>Capacité</Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
              {number('maxGuests', 'Max voyageurs', 'Adultes, ados et enfants de plus de 2 ans')}
              {number('maxBabies', 'Max bébés', '0 à 2 ans, ne comptent pas dans la capacité')}
            </Box>
            <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
              {number('doubleBeds', 'Lits doubles', '2 couchages chacun')}
              {number('singleBeds', 'Lits simples', '1 couchage chacun')}
            </Box>
          </Box>
        </CardContent>
      </Card>

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Typography variant="sectionHeader" gutterBottom sx={{ display: 'block' }}>Horaires &amp; ménage</Typography>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' } }}>
            <FormControl fullWidth size="small">
              <InputLabel>Heure d'arrivée</InputLabel>
              <Select value={form.defaultCheckIn || '15:00'} label="Heure d'arrivée" onChange={(e) => updateField('defaultCheckIn', e.target.value)}>
                {timeOptions.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl fullWidth size="small">
              <InputLabel>Arrivée au plus tard</InputLabel>
              <Select value={form.latestCheckIn || ((form.defaultCheckIn || '15:00') > '17:00' ? form.defaultCheckIn : '17:00')} label="Arrivée au plus tard" onChange={(e) => updateField('latestCheckIn', e.target.value)}>
                {timeOptions.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </Select>
              {errors.latestCheckIn && <FormHelperText error>{errors.latestCheckIn}</FormHelperText>}
            </FormControl>
            <FormControl fullWidth size="small">
              <InputLabel>Arrivée anticipée au plus tôt</InputLabel>
              <Select value={form.earliestCheckIn || '13:00'} label="Arrivée anticipée au plus tôt" onChange={(e) => updateField('earliestCheckIn', e.target.value)}>
                {timeOptions.filter((t) => (t > '10:00' && t <= (form.defaultCheckIn || '15:00')) || t === form.earliestCheckIn).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </Select>
              {errors.earliestCheckIn && <FormHelperText error>{errors.earliestCheckIn}</FormHelperText>}
            </FormControl>
            <FormControl fullWidth size="small">
              <InputLabel>Heure de départ</InputLabel>
              <Select value={form.defaultCheckOut || '10:00'} label="Heure de départ" onChange={(e) => updateField('defaultCheckOut', e.target.value)}>
                {timeOptions.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl fullWidth size="small">
              <InputLabel>Départ tardif au plus tard</InputLabel>
              <Select value={form.latestCheckOut || '13:00'} label="Départ tardif au plus tard" onChange={(e) => updateField('latestCheckOut', e.target.value)}>
                {timeOptions.filter((t) => (t >= (form.defaultCheckOut || '10:00') && t < '17:00') || t === form.latestCheckOut).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </Select>
              {errors.latestCheckOut && <FormHelperText error>{errors.latestCheckOut}</FormHelperText>}
            </FormControl>
            {number('cleaningHours', 'Temps de ménage (heures)', 'Réserve le créneau entre deux séjours.', { min: 0, step: 0.5 })}
          </Box>
        </CardContent>
      </Card>
    </>
  );
}
