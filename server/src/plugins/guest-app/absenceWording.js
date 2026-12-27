/** What this plugin says of « Fermetures & absences » (specs/pricing/closures-absences-split.md rule 19); `order` places its lines among the plugins'. */
module.exports = {
  order: 20,
  absences: {
    stops: ['Livraisons de la boutique : reprises au retour'],
    goes: ['Commandes de la boutique, livrées au retour'],
    purposes: ['livrer'],
  },
  groups: { orders: 'Commandes à livrer' },
};
