/** `bilingualText` (rule 7): the French and English sides of one text, « Non traduit » when the English is missing. */
import BilingualField from '../BilingualField';

export default function BilingualTextField({ field, value, onChange, error }) {
  const c = field.constraints || {};
  return (
    <BilingualField label={field.label} value={value || { fr: '', en: '' }} onChange={onChange} maxLength={c.maxLength} required={Boolean(c.required)} helperText={field.help || undefined} error={error} />
  );
}
