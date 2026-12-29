/**
 * FieldRenderer — one field of a screen, drawn by its type (specs/guest-app/guest-app-studio-subject-interface.md rule 7). The catalogue of types is closed: each
 * has one renderer in `components/fields/`, and a type this build does not know (a newer server) is drawn read-only with « Champ non pris en charge par cette version
 * du Studio » — never dropped silently (§3 edge cases).
 *
 * Props of every renderer:
 *   field    the descriptor `{ key, type, label, help, value, constraints, readOnly, link, options, props }`
 *   value    the draft's value of the field
 *   onChange(next)  writes the draft
 *   error    the server's refusal of this very field (`errors[field.key]`), or undefined
 *   errors   every refusal of the screen by path (`contacts.2.name`), for the composite types that draw their own sub-fields
 *   ctx      what the screen offers a field: `name` (the place), `media`, `op(fieldKey, op, body)`, `runAction`, `refresh`, `navigate`, `setBar`, … — see SubjectScreen
 *   section  the section the field sits alone in, for a renderer that draws its own card (`bare`); otherwise undefined
 *   sectionTitle  the title of the section the field is drawn in (a `readOnly` field does not repeat it)
 *
 * A `bare` renderer is the whole content of its section: it draws the card itself (title, description, header action) from `section`.
 */
import { Alert, Typography } from '@mui/material';
import SwitchField from './fields/SwitchField';
import TextInputField from './fields/TextInputField';
import NumberField from './fields/NumberField';
import ChoiceField from './fields/ChoiceField';
import CheckboxesField from './fields/CheckboxesField';
import BilingualTextField from './fields/BilingualTextField';
import ReadOnlyField from './fields/ReadOnlyField';
import ActionField from './fields/ActionField';
import RowsField from './fields/RowsField';
import ModuleListField from './fields/ModuleListField';
import MediaField from './fields/MediaField';
import MediaLibraryField from './fields/MediaLibraryField';
import WeeklyHoursField, { restoreAfterSave } from './fields/WeeklyHoursField';
import DateExceptionsField from './fields/DateExceptionsField';
import BookletPagesField from './fields/BookletPagesField';
import ShopItemsField from './fields/ShopItemsField';
import HomeBlocksField from './fields/HomeBlocksField';
import PlacesField from './fields/PlacesField';
import DemoLinkField from './fields/DemoLinkField';
import PostersField from './fields/PostersField';
import BedPlanField from './fields/BedPlanField';
import EstateMapField from './fields/EstateMapField';

/** Compact fields share a row on a wide screen; the others take the whole width. */
const COMPACT = new Set(['switch', 'number', 'readOnly', 'media']);

export const RENDERERS = Object.freeze({
  switch: { Component: SwitchField },
  text: { Component: TextInputField },
  url: { Component: TextInputField },
  position: { Component: TextInputField },
  number: { Component: NumberField },
  choice: { Component: ChoiceField },
  checkboxes: { Component: CheckboxesField },
  bilingualText: { Component: BilingualTextField },
  readOnly: { Component: ReadOnlyField },
  action: { Component: ActionField },
  rows: { Component: RowsField, bare: true },
  moduleList: { Component: ModuleListField },
  media: { Component: MediaField },
  mediaLibrary: { Component: MediaLibraryField, bare: true },
  weeklyHours: { Component: WeeklyHoursField, bare: true, restoreAfterSave },
  dateExceptions: { Component: DateExceptionsField },
  bookletPages: { Component: BookletPagesField, bare: true },
  shopItems: { Component: ShopItemsField, bare: true },
  homeBlocks: { Component: HomeBlocksField, bare: true },
  places: { Component: PlacesField, bare: true },
  demoLink: { Component: DemoLinkField },
  posters: { Component: PostersField },
  bedPlan: { Component: BedPlanField, bare: true },
  estateMap: { Component: EstateMapField, bare: true },
});

export const isKnown = (field) => Object.prototype.hasOwnProperty.call(RENDERERS, field.type);
export const isBare = (field) => isKnown(field) && Boolean(RENDERERS[field.type].bare);

/** Whether a field takes half a row on a wide screen: a short text (under 150 characters) or one of the compact types. */
export function isCompact(field) {
  if (field.type === 'text') return !(field.constraints && field.constraints.maxLength >= 150);
  return COMPACT.has(field.type);
}

export default function FieldRenderer({
  field, value, onChange, error, errors, ctx, section, sectionTitle,
}) {
  const entry = RENDERERS[field.type];
  if (!entry || !Object.prototype.hasOwnProperty.call(RENDERERS, field.type)) {
    return (
      <Alert severity="info" variant="outlined">
        {field.label ? <Typography component="span" sx={{ fontWeight: 600 }}>{`${field.label} : `}</Typography> : null}
        Champ non pris en charge par cette version du Studio
      </Alert>
    );
  }
  const { Component } = entry;
  return <Component field={field} value={value} onChange={onChange} error={error} errors={errors} ctx={ctx} section={section} sectionTitle={sectionTitle} />;
}
