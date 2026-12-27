/**
 * The first draft of the activity terms (« Séances et activités ») (specs/gift-vouchers/gift-voucher-campaigns.md rule 37), written from the text retained in
 * the bath-terms proposals page (folded into that spec, 2026-11-26) §8. A draft only: the operator reads it, edits it and publishes it.
 */

const frText = (name) => `### 1. Objet

Les présentes conditions régissent la réservation, par des clients non hébergés, de séances proposées par ${name}, ainsi que la vente et l'utilisation des bons cadeaux de séance. Les séjours restent régis par les conditions générales de location.

### 2. Réservation et paiement

Une séance est réservée en ligne, par téléphone ou sur place. Elle est confirmée par mail une fois payée en totalité ou couverte par un bon cadeau. Les prix sont en euros TTC. Le prix applicable est celui du jour de la réservation ou de l'achat du bon.

### 3. Déroulement et retard

La séance commence et se termine aux heures réservées. Un retard la raccourcit d'autant, sans prolongation ni réduction de prix. Sans nouvelles 30 minutes après l'heure prévue, la séance est considérée comme non honorée.

### 4. Report et annulation par le client

Une séance peut être reportée une fois, gratuitement, jusqu'à 48 heures avant son début, selon les disponibilités. Passé ce délai, ou en cas d'absence, la séance est due et le bon cadeau est considéré comme utilisé.

### 5. Météo et sécurité

Le bain a lieu par tous les temps. L'établissement peut suspendre une séance en cas d'orage, de vent violent ou de vigilance météo orange, ou pour une raison de sécurité. Il propose alors un report, ou le remboursement de la part payée si aucun report n'est possible, sans autre indemnité.

### 6. Santé

L'eau est chaude. Le bain est chauffé au bois : le poêle est brûlant et peut provoquer des brûlures en cas de contact. Le bain est déconseillé aux femmes enceintes et aux personnes souffrant de troubles cardiaques ou circulatoires, d'hypertension, d'épilepsie, ou de plaies et maladies contagieuses. Le bain est déconseillé aux enfants de moins de 12 ans. Il est interdit aux personnes sous l'emprise de l'alcool ou de stupéfiants. En réservant, le client déclare que chaque participant est apte à ce bain, qu'il pratique sous sa propre responsabilité. Il est recommandé de boire de l'eau et de ne pas dépasser 20 minutes d'immersion continue.

### 7. Participants et mineurs

Une séance accueille au plus le nombre de personnes indiqué à la réservation. Les mineurs restent sous l'entière responsabilité de leurs parents. Une personne en surnombre peut être refusée sans remboursement.

### 8. Hygiène et comportement

Douche avant le bain et maillot obligatoires. Ni verre, ni produit, ni animal dans l'eau. L'établissement peut interrompre une séance, sans remboursement, en cas de comportement qui met en cause la sécurité, la tranquillité des hôtes ou le matériel.

### 9. Effets personnels et dégradations

L'établissement ne répond pas des objets laissés dans les vestiaires ou aux abords du bain. Une dégradation est facturée au coût de la remise en état.

### 10. Bons cadeaux

Un bon cadeau est valable jusqu'à la date qu'il indique, calculée à partir de son paiement. Il est utilisable une seule fois, pour le contenu qu'il décrit, qui reste garanti même si les tarifs changent. Une partie non utilisée ne donne lieu à aucun remboursement ni avoir. Le bon n'est ni remboursable, ni échangeable contre de l'argent, ni prolongeable. Il est transmissible, et le code seul permet de l'utiliser : un bon perdu dont le code est connu de l'acheteur peut être renvoyé à l'adresse de l'achat. Un bon de séance ne peut pas régler un séjour, et un bon de séjour ne peut pas régler une séance.

### 11. Droit de rétractation

Un bon cadeau acheté en ligne peut être annulé et remboursé dans les 14 jours qui suivent son achat, tant qu'il n'a pas été utilisé (article L221-18 du Code de la consommation). Une séance réservée à une date précise n'ouvre pas de droit de rétractation (article L221-28, 12°).

### 12. Réclamations et droit applicable

Toute réclamation s'adresse par écrit à l'établissement. Les présentes conditions sont soumises au droit français.
`;

const enText = (name) => `### 1. Purpose

These terms govern the booking, by guests who are not staying at the property, of sessions offered by ${name}, and the sale and use of session gift vouchers. Stays remain governed by the general terms of rental.

### 2. Booking and payment

A session is booked online, by phone or on site. It is confirmed by email once paid in full or covered by a gift voucher. Prices are in euros, taxes included. The price that applies is the one on the day of the booking or of the purchase of the voucher.

### 3. Course of the session and late arrival

The session starts and ends at the booked times. A late arrival shortens it by the same amount, with no extension and no price reduction. With no news 30 minutes after the planned time, the session is considered missed.

### 4. Rescheduling and cancellation by the guest

A session can be rescheduled once, free of charge, up to 48 hours before it starts, subject to availability. After that, or in case of no-show, the session is due and the gift voucher is considered used.

### 5. Weather and safety

The bath takes place in all weather. The establishment may suspend a session in case of storm, violent wind or orange weather alert, or for a safety reason. It then offers a new date, or a refund of the amount paid if no new date is possible, with no other compensation.

### 6. Health

The water is hot. The bath is heated with wood: the stove is very hot and can cause burns on contact. The bath is not recommended for pregnant women and for people with heart or circulatory problems, high blood pressure, epilepsy, or open wounds and contagious diseases. The bath is not recommended for children under 12. It is forbidden to anyone under the influence of alcohol or drugs. By booking, the guest declares that every participant is fit for this bath, which is taken at their own risk. Drinking water and not staying in the bath for more than 20 continuous minutes is recommended.

### 7. Participants and minors

A session takes at most the number of people stated when booking. Minors remain under the full responsibility of their parents. An extra person may be refused without refund.

### 8. Hygiene and behaviour

A shower before the bath and swimwear are compulsory. No glass, product or animal in the water. The establishment may stop a session, without refund, in case of behaviour that endangers safety, the peace of the other guests or the equipment.

### 9. Personal belongings and damage

The establishment is not liable for items left in the changing rooms or around the bath. Damage is invoiced at the cost of repair.

### 10. Gift vouchers

A gift voucher is valid until the date it states, counted from its payment. It can be used once, for the content it describes, which stays guaranteed even if prices change. An unused part gives no right to a refund or a credit note. The voucher cannot be refunded, exchanged for money or extended. It can be passed on, and the code alone allows its use: a lost voucher whose code is known to the buyer can be sent again to the address used for the purchase. A session voucher cannot pay for a stay, and a stay voucher cannot pay for a session.

### 11. Right of withdrawal

A gift voucher bought online can be cancelled and refunded within 14 days of its purchase, as long as it has not been used (article L221-18 of the French Consumer Code). A session booked for a specific date gives no right of withdrawal (article L221-28, 12°).

### 12. Complaints and applicable law

Any complaint must be sent to the establishment in writing. These terms are governed by French law.
`;

/**
 * `{ fr, en }` read live: the establishment's name comes from the settings the day the draft is seeded (a new install), so a stored draft or a published
 * version is never rewritten. Without a name the draft says « l'établissement ».
 */
function createTermsSeed({ companyName = () => '' } = {}) {
  const nameOf = (fallback) => {
    try { return String(companyName() || '').trim() || fallback; } catch { return fallback; }
  };
  return {
    get fr() { return frText(nameOf('l\'établissement')); },
    get en() { return enText(nameOf('the establishment')); },
  };
}

module.exports = { createTermsSeed };
