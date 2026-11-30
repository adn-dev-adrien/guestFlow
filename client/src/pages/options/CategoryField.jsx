/**
 * « Catégorie » of the option editor — a free-text field with the labels already in use as one-tap
 * suggestions, so « Boissons » and « Boisson » do not diverge by a typo
 * (specs/options/option-categories.md §3 rule 6, specs/options/options-resources-ux.md rule 13). Typing a new label is how
 * a category is created. « Toujours visible » appears once the option belongs to a category (rule 9bis).
 *
 * Below it, « Commune à tout le séjour » (specs/reservations/composed-stay-shared-options.md rules 1, 2): on a NEW option the box starts ticked when the category typed already holds a
 * stay-wide option (`stayWideCategories`, the server's list) until the operator touches it.
 *
 * Props: form, setForm, suggestions (string[] — the category labels of the catalogue), stayWideCategories (string[]), isNew (boolean)
 */
import React from 'react';
import { Box, Button, Checkbox, FormControlLabel, TextField, Typography } from '@mui/material';

const SHORT = 28;

export default function CategoryField({
  form, setForm, suggestions = [], stayWideCategories = [], isNew = false,
}) {
  const current = String(form.category || '').trim();
  const grouped = Boolean(current);
  const setCategory = (category) => setForm({
    ...form,
    category,
    ...(isNew && !form.stayWideTouched ? { stayWide: stayWideCategories.includes(String(category).trim()) } : {}),
  });
  return (
    <Box>
      <TextField
        label="Catégorie"
        fullWidth
        value={form.category || ''}
        onChange={(e) => setCategory(e.target.value)}
        helperText="Regroupement dans un menu dépliant (vide : aucun)."
      />
      {suggestions.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1 }} role="group" aria-label="Catégories existantes">
          {suggestions.map((label) => (
            <Button
              key={label}
              size="small"
              title={label}
              aria-pressed={current === label}
              onClick={() => setCategory(label)}
              sx={{
                borderRadius: 99, minHeight: { xs: 44, sm: 32 }, textTransform: 'none', fontWeight: 500,
                border: '1px', borderStyle: current === label ? 'solid' : 'dashed', borderColor: current === label ? 'primary.main' : 'divider',
                color: current === label ? 'primary.main' : 'text.primary',
              }}
            >
              {label.length > SHORT ? `${label.slice(0, SHORT - 2)}…` : label}
            </Button>
          ))}
        </Box>
      )}
      <FormControlLabel
        sx={{ mt: 1, display: 'flex' }}
        control={<Checkbox checked={Boolean(form.stayWide)} onChange={(e) => setForm({ ...form, stayWide: e.target.checked, stayWideTouched: true })} />}
        label={(
          <Box>
            <Typography variant="body2">Commune à tout le séjour</Typography>
            <Typography variant="caption" color="text.secondary">
              Sur une fiche à plusieurs logements ou une privatisation, l’option n’apparaît qu’une fois, pour tout le groupe.
            </Typography>
          </Box>
        )}
      />
      {grouped && (
        <FormControlLabel
          sx={{ mt: 1 }}
          control={<Checkbox checked={Boolean(form.alwaysVisible)} onChange={(e) => setForm({ ...form, alwaysVisible: e.target.checked })} />}
          label={(
            <Box>
              <Typography variant="body2">Toujours visible</Typography>
              <Typography variant="caption" color="text.secondary">
                L’option reste affichée même quand le menu est replié et qu’elle n’est pas sélectionnée.
              </Typography>
            </Box>
          )}
        />
      )}
    </Box>
  );
}
