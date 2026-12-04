/**
 * The catalogue keys of the plugin's translatable labels (specs/gift-vouchers/gift-voucher-titles-translated.md rule 2): the one place
 * that spells them, shared by the source the plugin declares and the controller that reads the translation back. The key is the
 * provenance of the text, never the text, so a renamed campaign keeps its translation.
 */

const KIND = 'gift-vouchers.campaign.title';
const KIND_LABEL = 'Bon cadeau · nom';

const campaignTitleKey = (id) => `gift-vouchers:campaign:${Number(id)}:title`;

module.exports = { KIND, KIND_LABEL, campaignTitleKey };
