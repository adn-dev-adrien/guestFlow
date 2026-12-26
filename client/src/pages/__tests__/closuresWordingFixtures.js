// What `GET /api/absences/wording` answers on the owner's instance (every plugin on): the screen's lines, word for word.
export const FULL_WORDING = {
  closures: {
    stops: ['Réservation des nuits : site, plateformes et iCal', 'Séances, quand tous les logements sont fermés', 'Nuits retirées du taux d’occupation'],
    goes: ['Vente des bons cadeaux', 'Refusée s’il existe déjà une réservation sur ces dates'],
  },
  absences: {
    stops: ['Séances pendant l’absence, et celles à allumer pendant', 'Livraisons de la boutique : reprises au retour'],
    goes: ['Réservation des nuits, partout', 'Commandes de la boutique, livrées au retour', 'Vente des bons cadeaux', 'Ce qui est déjà réservé est honoré'],
    emptyMessage: 'Indiquez quand personne n’est sur place pour préparer une séance ou livrer.',
  },
};

// An instance without any plugin: the nights only, and no « Absences ».
export const BARE_WORDING = {
  closures: {
    stops: ['Réservation des nuits : site, plateformes et iCal', 'Nuits retirées du taux d’occupation'],
    goes: ['Refusée s’il existe déjà une réservation sur ces dates'],
  },
  absences: null,
};
