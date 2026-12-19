/**
 * Which deposit applies, as a line under each deposit setting (specs/settings/settings-fewer-fields.md rule 9). It decides nothing:
 * the general switch is read with the engine's own predicate (`isDepositFlagOff`, the one `pricing/schedule.js` applies to a stay), and
 * the general switch outranks the property's and the platform's, as in the engine's chain. Each setting gets the line of both of its
 * states, `{ on, off }`, so the screen shows the line of the switch as it stands in the form without computing a word.
 */

const GENERAL_OFF = 'Réglage général sur « Aucun acompte » : celui-ci ne s’applique pas.';

const same = (line) => ({ on: line, off: line });

function general() {
  return {
    on: 'L’acompte de chaque logement s’applique (réglé dans la fiche du logement).',
    off: 'Aucun acompte : le séjour est réglé en une fois, dès que les dates sont prises.',
  };
}

function property({ generalOff }) {
  if (generalOff) return same(GENERAL_OFF);
  return {
    on: 'Le séjour est payé en deux fois : un acompte à la réservation, le solde avant l’arrivée.',
    off: 'Le séjour est payé en une fois, à la réservation.',
  };
}

function platform({ generalOff }) {
  if (generalOff) return same(GENERAL_OFF);
  return { on: 'S’applique, sauf pour un logement sans acompte.', off: 'Aucun acompte : le séjour se règle en une fois.' };
}

module.exports = { general, property, platform };
