/**
 * SettingsCompanySection — "Informations sur votre activité" card.
 *
 * Composes LogoUpload + identity fields + bank details.
 *
 * Props:
 *   values:      { name, address, email, phone, siret, tva, iban, bic, bankName, logoPath, logoDarkPath, … }
 *                (plugin fields of the `settings.etablissement` slot read and write the same object)
 *   errors:      { companyEmail?, companyPhone?, companySiret?, companyTva?, companyIban?, companyBic? }
 *   onChange:    (key, value) => void   — key is one of the `values` field names
 *   onUploadLogo: (file: File) => Promise
 *   onDeleteLogo: () => Promise
 *   logoVersion?: string — appended to the preview as `?v=` once a logo is uploaded (same path, new bytes)
 *   onUploadLogoDark / onDeleteLogoDark: the optional « Logo sur fond sombre » of the guest emails' night variant
 *                (specs/emails/guest-email-branding.md rule 4bis), same contract as the logo
 *   logoDarkVersion?: string — same as `logoVersion`, for the night logo
 *   derived:     { companyTva, bankAccountHolder } — what the server works out of the saved values, shown as captions
 *   disabled:    boolean
 */
import React from 'react';
import { Card, CardContent, Stack, Typography, TextField, Divider, Box } from '@mui/material';
import LogoUpload from './LogoUpload';
import HelpedTextField from './HelpedTextField';
import Slot from '../plugins/sdk/Slot';

export default function SettingsCompanySection({
  values,
  errors = {},
  onChange,
  onUploadLogo,
  onDeleteLogo,
  logoVersion = '',
  onUploadLogoDark,
  onDeleteLogoDark,
  logoDarkVersion = '',
  derived = {},
  disabled = false,
}) {
  const v = values || {};
  const set = (k) => (val) => onChange(k, val);
  const setEvt = (k) => (e) => onChange(k, e.target.value);

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Box>
            <Typography variant="sectionHeader">
              Informations sur l’activité
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Affichées sur les devis (en-tête et pied de page).
            </Typography>
          </Box>

          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
              Logo
            </Typography>
            <LogoUpload
              value={v.logoPath && logoVersion ? `${v.logoPath}?v=${logoVersion}` : (v.logoPath || '')}
              onUpload={onUploadLogo}
              onDelete={onDeleteLogo}
              disabled={disabled}
              accept="image/png,image/jpeg"
              helperText="Affiché sur les devis et dans l’onglet du navigateur. PNG ou JPEG, 2 Mo maximum."
            />
          </Box>

          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
              Logo sur fond sombre
            </Typography>
            <LogoUpload
              value={v.logoDarkPath && logoDarkVersion ? `${v.logoDarkPath}?v=${logoDarkVersion}` : (v.logoDarkPath || '')}
              onUpload={onUploadLogoDark}
              onDelete={onDeleteLogoDark}
              disabled={disabled}
              accept="image/png,image/jpeg"
              placeholder="Aucun logo sombre"
              previewBg="grey.900"
              helperText="Facultatif. Utilisé en mode sombre, avec le logo principal ; sans lui, le logo principal s’affiche sur une pastille blanche. PNG ou JPEG, 2 Mo maximum."
            />
          </Box>

          <TextField
            label="Raison sociale"
            value={v.name || ''}
            onChange={setEvt('name')}
            fullWidth
            disabled={disabled}
            helperText="Nom officiel de l’entreprise."
          />

          <TextField
            label="Adresse"
            value={v.address || ''}
            onChange={setEvt('address')}
            fullWidth
            multiline
            minRows={2}
            disabled={disabled}
            helperText="Retours à la ligne acceptés."
          />

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <HelpedTextField
              label="E-mail de contact"
              value={v.email || ''}
              onChange={set('email')}
              helperText="Affiché sur les devis. Sert aussi d’adresse d’envoi des e-mails, sauf autre adresse choisie."
              error={errors.companyEmail}
              disabled={disabled}
            />
            <TextField
              label="Téléphone"
              value={v.phone || ''}
              onChange={setEvt('phone')}
              fullWidth
              error={Boolean(errors.companyPhone)}
              helperText={errors.companyPhone}
              disabled={disabled}
            />
          </Stack>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <HelpedTextField
              label="SIRET"
              value={v.siret || ''}
              onChange={set('siret')}
              helperText="14 chiffres."
              error={errors.companySiret}
              disabled={disabled}
            />
            <HelpedTextField
              label="TVA intracommunautaire"
              value={v.tva || ''}
              onChange={set('tva')}
              helperText={!v.tva && derived.companyTva
                ? `${derived.companyTva}, calculée du SIRET. À remplir seulement pour un autre numéro.`
                : 'Format FRxx + 11 chiffres. Laissé vide, le numéro est calculé du SIRET, sauf si l’entreprise n’est pas assujettie.'}
              error={errors.companyTva}
              disabled={disabled}
            />
          </Stack>

          <Divider />
          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
            Coordonnées bancaires
          </Typography>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              label="Titulaire du compte"
              value={v.bankName || ''}
              onChange={setEvt('bankName')}
              helperText={v.bankName || !derived.bankAccountHolder ? undefined : `${derived.bankAccountHolder}, le nom de l’entreprise.`}
              fullWidth
              disabled={disabled}
            />
            <HelpedTextField
              label="BIC"
              value={v.bic || ''}
              onChange={set('bic')}
              helperText="8 ou 11 caractères."
              error={errors.companyBic}
              disabled={disabled}
            />
          </Stack>

          <HelpedTextField
            label="IBAN"
            value={v.iban || ''}
            onChange={set('iban')}
            helperText="Ex : FR76 3000 6000 0112 3456 7890 189"
            error={errors.companyIban}
            disabled={disabled}
          />

          {/* Fields plugins add to the card (`settings.etablissement`), e.g. the SAS's « Code portail »
              (specs/platforms/platform-settings-relay-and-review.md rule 11). */}
          <Slot name="settings.etablissement" values={v} onChange={onChange} disabled={disabled} />
        </Stack>
      </CardContent>
    </Card>
  );
}
