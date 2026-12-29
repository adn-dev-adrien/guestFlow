// Abritel's booking mail as plain text (layout of 2026-12: label on a line, value indented on the next), with a
// fictitious guest — the repository is public.
const NB = ' ';
const NN = ' ';
const REPLY_TO = '11111111-2222-3333-4444-555555555555@messages.homeaway.com';

const bookingMail = ({
  code = 'HA-ABC123', dates = '3 janv. - 5 janv. 2027, 2 nuits', party = '10 adultes, 0 enfant', name = 'MARTIN Lucas',
  phone = '+330600000001', message = null, lines = [['2 nuits', '656,00']], total = '656,00', tax = '24,00',
  commission = '78,72', fee = 'À confirmer', payout = '577,28', listing = '#2577203',
} = {}) => [
  'Votre réservation est confirmée', '',
  'Propriété', `  ${listing}`, 'Logement', '  unit_2754136',
  'Numéro de réservation', `  ${code}`,
  'Dates de séjour', `  ${dates}`,
  'Nombre de vacanciers', `  ${party}`,
  'Nom du vacancier', `  ${name}`,
  'Numéro de téléphone du vacancier', `  ${phone}`,
  ...(message ? ['-------', '', 'Message du vacancier', message, '', '-------'] : []),
  'Paiement du voyageur',
  ...lines.map(([label, amount]) => `${label}${NB}${NB}${amount}${NB}€`),
  'Montant de la réservation', `  ${total}${NB}€`,
  'Taxes de séjour que nous reversons', `  ${tax}${NB}€`,
  'Frais de service voyageur*', '  64,40 €',
  'Paiement total',
  'Commission de base', `  ${commission}${NB}€`,
  'Dont 12,22 € de TVA',
  'Frais de transaction*', `  ${fee}`,
  'Paiement estimé**', `  ${payout}${NB}€`,
  '* Montants indicatifs.',
].join('\n');

const BOOKING_MAIL = bookingMail();

// A booking with a member discount, cleaning and extra guests; thousands written with a narrow no-break space.
const EXTRAS_MAIL = bookingMail({
  dates: '24 sept. - 27 sept. 2027, 3 nuits',
  lines: [['3 nuits', `1${NN}080,00`], ['Offre réservée aux membres', '-108,00'], ['Frais de nettoyage', '40,00'], ['Frais par vacanciers supplémentaires', '210,00']],
  total: `1${NN}222,00`, commission: '73,32', payout: `1${NB}148,68`,
});

module.exports = { bookingMail, BOOKING_MAIL, EXTRAS_MAIL, REPLY_TO, NB, NN };
