/**
 * PropertyIdentifierField — the Airbnb listing of a property, in the property sheet (specs/plugins/plugins-list-detail.md
 * rule 16, slot `property.platforms`). The listing is read from the property's Airbnb iCal feed (specs/platforms/airbnb-mail-intake.md
 * rule 11); the field only corrects it. Props: propertyId, canManage.
 */
import React from 'react';
import { PropertyIdentifierInput } from '../sdk';

export default function PropertyIdentifierField({ propertyId, canManage = true }) {
  return (
    <PropertyIdentifierInput
      propertyId={propertyId}
      base="/airbnb-intake"
      label="Annonce Airbnb"
      sanitize={(text) => text.trim()}
      placeholder={(answer) => (answer.detected ? `Reconnue : ${answer.detected}` : 'Aucun flux iCal Airbnb : coller le lien de l’annonce')}
      helperText="Reconnue d’après le flux iCal Airbnb : à saisir seulement pour la corriger."
      disabled={!canManage}
    />
  );
}
