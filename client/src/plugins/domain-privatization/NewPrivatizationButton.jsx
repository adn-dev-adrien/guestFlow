/**
 * NewPrivatizationButton — « Nouvelle privatisation », beside « Nouveau devis » on the devis list: opens the
 * fiche in devis mode with the composition of the domain started (specs/reservations/domain-privatization.md §6).
 */
import React from 'react';
import { Button } from '@mui/material';
import ApartmentIcon from '@mui/icons-material/Apartment';
import { useNavigate } from 'react-router';
import { PLUGIN_ID } from './constants';

export default function NewPrivatizationButton() {
  const navigate = useNavigate();
  return (
    <Button
      variant="outlined"
      color="inherit"
      size="small"
      startIcon={<ApartmentIcon />}
      onClick={() => navigate(`/reservations/new?mode=devis&composition=${PLUGIN_ID}`)}
    >
      Nouvelle privatisation
    </Button>
  );
}
