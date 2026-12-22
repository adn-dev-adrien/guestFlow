// The two measured host pages of specs/platforms/airbnb-contact-userscript.md §1, condensed, with fictitious people.
const CODE = 'HMN2HQHJAQ';
const OTHER_CODE = 'HMZX4K7Q2T';

// U+202A … U+202C wrap the number, as Airbnb does.
const wrapped = (n) => `‪${n}‬`;

// Only a co-traveller wrote a residence.
const PAGE_CO_TRAVELLER_RESIDENCE = `Groupe de 11 réservé par Lucas
26–30 déc. · 4 nuits
Qui participe ?
Lucas Delmas
Claire
Lieu de résidence : Rennes, France
+11
3 adultes, 6 enfants, 2 bébés
Code de confirmation
${CODE}
`;

// The booker wrote his own, abroad.
const PAGE_BOOKER_RESIDENCE = `Groupe de 2 réservé par Lucas
Qui participe ?
Lucas Delmas
Lieu de résidence : Montréal, Canada
Claire
Lieu de résidence : Rennes, France
2 adultes
Code de confirmation
${OTHER_CODE}
`;

// Nobody wrote one.
const PAGE_NO_RESIDENCE = `Groupe de 2 réservé par Lucas
Qui participe ?
Lucas Delmas
Claire
2 adultes
Code de confirmation
${CODE}
`;

const MANAGE = (owner = 'Lucas', number = wrapped('+33 6 12 34 56 78')) => `Gérer la réservation
Afficher sur le calendrier
Numéro de téléphone : ${owner}
${number}
Modifier la réservation
`;

module.exports = { CODE, OTHER_CODE, wrapped, MANAGE, PAGE_CO_TRAVELLER_RESIDENCE, PAGE_BOOKER_RESIDENCE, PAGE_NO_RESIDENCE };
