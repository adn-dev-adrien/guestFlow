// The party of an outside booking, corrected on its fiche (specs/site/site-outside-resource-booking.md rule 26, specs/resources/per-person-equipment.md rule 24): saved when the field is
// left, empty meaning none; the server re-prices the visit's equipment and may refuse (« Déjà réglé pour 4 personnes. », « Fixé par le bon : 4 personnes. ») — its sentence stays under the field.
// Props: bookingId, people (number | null), onSaved () => void, disabled?
import React, { useEffect, useState } from 'react';
import { TextField } from '@mui/material';
import { api } from '../sdk';

const FAILED = 'Le nombre de personnes n’a pas pu être enregistré.';

export default function PeopleField({
  bookingId, people, onSaved, disabled = false,
}) {
  const stored = people ? String(people) : '';
  const [value, setValue] = useState(stored);
  const [error, setError] = useState('');
  useEffect(() => { setValue(stored); }, [stored]);
  const commit = async () => {
    const next = value.trim();
    if (next === stored) return;
    try {
      await api.setResourceBookingPeople(bookingId, next === '' ? null : next);
      setError('');
      onSaved();
    } catch (e) {
      setError((e && e.message) || FAILED);
    }
  };
  return (
    <TextField
      label="Personnes"
      size="small"
      value={value}
      disabled={disabled}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
      error={Boolean(error)}
      helperText={error || undefined}
      sx={{ maxWidth: 160 }}
      slotProps={{ htmlInput: { inputMode: 'numeric', style: { fontSize: 16 } } }}
    />
  );
}
