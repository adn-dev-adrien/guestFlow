/**
 * `text`, `url`, `position` (rule 7): a TextField. `constraints` carry `required`, `maxLength` (a counter when nothing else is said under the field);
 * `props` carry the free input attributes (placeholder, inputMode, autoCapitalize, spellCheck, autoComplete) and `emptyHelp`, what is said under a
 * required field that is still empty. A refusal (`error`) is the server's sentence, drawn under the field.
 */
import { TextField } from '@mui/material';

export default function TextInputField({ field, value, onChange, error }) {
  const { constraints = {}, props = {} } = field;
  const text = value ?? '';
  const emptyRequired = Boolean(props.emptyHelp && constraints.required && !String(text).trim());
  const helper = error || (emptyRequired ? props.emptyHelp : field.help) || (constraints.maxLength ? `${text.length}/${constraints.maxLength}` : undefined);
  return (
    <TextField
      label={field.label}
      required={Boolean(constraints.required)}
      value={text}
      onChange={(e) => onChange(e.target.value)}
      placeholder={props.placeholder}
      error={Boolean(error) || emptyRequired}
      helperText={helper}
      fullWidth
      slotProps={{
        htmlInput: {
          maxLength: constraints.maxLength, autoCapitalize: props.autoCapitalize, spellCheck: props.spellCheck, autoComplete: props.autoComplete, inputMode: props.inputMode,
        },
      }}
    />
  );
}
