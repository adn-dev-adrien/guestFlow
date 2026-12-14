/**
 * ResourceEquipmentFields — the equipment per person of a resource sold by the hour, in the « Prix » section of its editor
 * (specs/resources/per-person-equipment.md rule 1): a catalogue article billed per unit, and how many people an outside price already includes.
 * Generic: it names no article; the operator picks it and its own name is what screens show. The server judges both fields (422 by field).
 *
 * Props: value `{ equipmentArticleRef, equipmentIncludedExternal, sessionMaxPeople }`, onChange(patch), errors `{ [field]: message }`
 */
import React, { useEffect, useState } from 'react';
import { Box, FormHelperText, MenuItem, TextField } from '@mui/material';
import { catalogueApi } from '../../services/catalogueApi';
import BoundedNumberField from '../../components/BoundedNumberField';
import { TEXTS } from '../../constants/optionsResourcesTexts';

const DEFAULT_MAX_PEOPLE = 20;
// An article billed per unit whatever the stay: a fixed price (the server refuses any other).
const isFixedPrice = (option) => !option.archivedAt && ['per_stay', 'free'].includes(option.priceType || 'per_stay');

export default function ResourceEquipmentFields({ value, onChange, errors = {} }) {
  const [options, setOptions] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    catalogueApi.getOptions().then((list) => { if (current) setOptions(Array.isArray(list) ? list : []); }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, []);
  const chosen = value.equipmentArticleRef || '';
  const choices = (options || []).filter((o) => isFixedPrice(o) || `option:${o.id}` === chosen);
  const max = Number(value.sessionMaxPeople) > 0 ? Number(value.sessionMaxPeople) : DEFAULT_MAX_PEOPLE;
  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <TextField
        select
        size="small"
        label={TEXTS.equipment}
        value={options === null && chosen ? chosen : (choices.some((o) => `option:${o.id}` === chosen) ? chosen : '')}
        onChange={(e) => onChange({ equipmentArticleRef: e.target.value, ...(e.target.value ? {} : { equipmentIncludedExternal: '0' }) })}
        error={Boolean(errors.equipmentArticleRef) || failed}
        helperText={errors.equipmentArticleRef || (failed ? TEXTS.equipmentLoadFailed : TEXTS.equipmentHelp)}
        fullWidth
      >
        <MenuItem value="">{TEXTS.equipmentNone}</MenuItem>
        {options === null && chosen && <MenuItem value={chosen}>{chosen}</MenuItem>}
        {choices.map((o) => <MenuItem key={o.id} value={`option:${o.id}`}>{o.title}</MenuItem>)}
      </TextField>
      {chosen && (
        <Box>
          <BoundedNumberField
            label={TEXTS.equipmentIncluded}
            size="small"
            value={value.equipmentIncludedExternal === '' ? 0 : Number(value.equipmentIncludedExternal)}
            onCommit={(next) => onChange({ equipmentIncludedExternal: String(next) })}
            limits={{ min: 0, max, integer: true }}
            error={errors.equipmentIncludedExternal || ''}
            sx={{ maxWidth: 240 }}
          />
          <FormHelperText>{TEXTS.equipmentIncludedHelp}</FormHelperText>
        </Box>
      )}
    </Box>
  );
}
