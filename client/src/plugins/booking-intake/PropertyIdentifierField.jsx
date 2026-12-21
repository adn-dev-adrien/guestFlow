/**
 * PropertyIdentifierField — the Booking establishment number of a property, in the property sheet
 * (specs/plugins/plugins-list-detail.md rule 16, slot `property.platforms`). Props: propertyId, canManage.
 */
import React from 'react';
import { PropertyIdentifierInput } from '../sdk';

export default function PropertyIdentifierField({ propertyId, canManage = true }) {
  return (
    <PropertyIdentifierInput
      propertyId={propertyId}
      base="/booking-intake"
      label="N° d’établissement Booking"
      sanitize={(text) => text.replace(/\D/g, '')}
      inputMode="numeric"
      disabled={!canManage}
    />
  );
}
