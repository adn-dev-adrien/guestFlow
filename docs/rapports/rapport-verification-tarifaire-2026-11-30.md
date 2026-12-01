# Vérification tarifaire Domaine Solio, 30/11/2026

Audit en lecture seule. Rien n'a été modifié, ni dans GuestFlow ni sur une plateforme.

Sources : API de GuestFlow en production (options, ressources, recettes `gite-2027` 3.7.0 et `aventura-lodge-2026` 1.2.0, grille « Prix plateformes », devis calculés, 22 séjours plateformes encaissés), pages publiques Booking et Airbnb lues le 30/11/2026. Abritel et les extranets n'ont pas pu être lus (voir partie 6).

## 1. Résumé

1. **La « promotion de -23 % » de L'Estiva n'est pas une promotion parasite.** C'est la dégressivité 2 nuits de la recette (-24 %), posée volontairement dans Booking. Le net encaissé (297,21 € pour le week-end de Pentecôte) dépasse la cible GuestFlow (296,40 €).
2. **Le plancher « 160 € nets par nuit quel que soit le séjour » n'est pas la règle de la recette.** 160 € est la cible de la première nuit en basse saison. La recette elle-même vend 2 nuits à 121,60 € nets la nuit, y compris en direct. À trancher par Adrien.
3. **Booking et Airbnb encaissent ce que GuestFlow vise, à moins de 2 % près**, sur les 9 combinaisons testées. Aucune dérive de prix constatée.
4. Incohérences réelles : lit bébé (5 € dans GuestFlow, gratuit sur Booking), commission Abritel (12 % dans GuestFlow, 15 % annoncés par Abritel en octobre), recette 1.2.0 de L'Estiva non appliquée (ménage Airbnb de 13 € absent de GuestFlow).
5. À contrôler : taxe de séjour prélevée par Airbnb sur La Granja (environ 3,15 € à 3,66 € par personne et par nuit, contre 1,20 € attendus).

## 2. Ce que le prompt affirmait, et ce qui est vrai

| Affirmation du prompt | Constat | Source |
| --- | --- | --- |
| Petit-déjeuner 10 € par personne et par jour, dans les deux | Vrai. Prix par défaut de l'option : 8 €, mais 10 € posé sur chaque logement. Booking affiche 10 € sur les deux. | Option 6, `propertyPrices` ; pages Booking |
| Serviettes 8 € par personne | Vrai pour La Granja seulement. À L'Estiva, le linge de toilette est offert par défaut. | Option 9, `propertyDefaults` |
| La Granja : linge de lit compris | Vrai (offert par défaut, `bedLinenProvided` = 1). | Option 8 |
| Lit bébé gratuit sur Booking | Vrai sur Booking (« Gratuit », 0 à 3 ans, les deux). Mais l'option GuestFlow « Lit bébé » vaut **5 € par séjour**. | Option 33 ; pages Booking |
| Bain nordique : une session offerte, tarif journée et soirée | Une **heure** offerte (60 min), dans les deux logements. Heures suivantes pour les logés : **20 €** en journée, **30 €** en soirée (dès 20 h). Première heure si elle n'était pas offerte : 30 € et 50 €. | Ressource 2 |
| La Granja : 10 personnes, 4 chambres | Base de prix 10 personnes, mais capacité **13** (25 € par nuit et par personne au-delà de 10). Le nombre de chambres n'est pas stocké. | Logement 1 |
| L'Estiva : 5 personnes, base 2 | Vrai. Supplément : 15 € la 1re nuit puis 8 € par nuit et par personne au-delà de 2 (Airbnb : 17 € à plat, décidé le 15/10). | Logement 2, recette |
| L'Estiva saisonnière | Vrai : fermée du 15/10 au 31/03. Booking refuse bien le 15/10/2027. | Fermetures GuestFlow |
| -23 % : 487 € barré, 373 € pour 2 nuits, environ 158 € nets la nuit | Prix exacts (15 au 17/05/2027). **Net faux** : 373 € comprennent 17,32 € de taxes, et la commission retenue par GuestFlow est 16,44 %, pas 15 %. Net réel : **148,60 € par nuit**, conforme à la recette. | Page Booking, grille GuestFlow |
| Prix affiché quasi identique sur tous les canaux | Contradictoire avec la règle suivante du prompt. La règle réelle est : **même net**, donc prix affiché différent selon la commission (basse saison L'Estiva : direct 179 €, Abritel 182 €, Airbnb 190 €, Booking 192 €). | Grille « Prix plateformes » |
| Aucun tarif enfant | Vrai sur Booking (aucune condition tarifaire enfant affichée). Non vérifié dans l'extranet. | Pages Booking |
| Ménage : ne doit pas apparaître | **Faux.** Des frais de ménage Airbnb sont facturés volontairement depuis le 26/10/2026 (La Granja 122 €, L'Estiva 13 €) : compensation des corvées interdites par Airbnb. Booking : aucun ménage facturé. | Mémoire du 26/10, devis Airbnb |

## 3. Commissions retenues

| Canal | Taux dans GuestFlow | Taux constaté sur les séjours encaissés | Hypothèse du rapport |
| --- | --- | --- | --- |
| Booking | 16,44 % | 11,9 % à 16,8 % (16 séjours, hors taxe de séjour) | 16,44 % (prudent) |
| Airbnb | 15,5 % | 15,7 % sur L'Estiva, 11,5 % à 18,2 % sur La Granja | 15,5 % |
| Abritel | 12 % | 12 %, sans frais de paiement, lu le 30/11 dans l'Espace Propriétaire (Formule à la commission, les deux annonces) | 12 % |

## 4. Tableau comparatif

Lecture : « affiché » = total payé par le voyageur, taxes comprises. « Héb. » = hébergement seul, hors taxes et hors ménage. « Net » = hébergement après commission. « Écart » = net de la plateforme moins cible nette GuestFlow.

### L'Estiva (2 adultes)

| Dates testées | GuestFlow direct (cible nette) | Booking affiché / héb. / net | Airbnb affiché / héb. / net | Écart net Booking | Écart net Airbnb |
| --- | --- | --- | --- | --- | --- |
| Nuit seule, mer. 12 au 13/05/2027, basse | 179,00 € (160,00 €) | 202 € / 192,00 € / 160,43 € | 212,68 € / 190,00 € (+13 € ménage) / 160,55 € | +0,43 € (+0,3 %) | +0,55 € (+0,3 %) |
| Week-end basse, 21 au 23/05/2027 | 272,08 € (243,20 €) | 306 € (barré 403 €) / 291,84 € / 243,86 € | 317,68 € / 288,80 € (+13 €) / 244,04 € | +0,66 € (+0,3 %) | +0,84 € (+0,3 %) |
| Week-end de Pentecôte, 15 au 17/05/2027, moyenne | 328,32 € (296,40 €) | 373 € (barré 487 €) / 355,68 € / 297,21 € | 383,44 € / 351,12 € (+13 €) / 296,70 € | +0,81 € (+0,3 %) | +0,30 € (+0,1 %) |
| Week-end septembre, 10 au 12/09/2027, basse | 272,08 € (243,20 €) | 306 € / 291,84 € / 243,86 € | 317,68 € / 288,80 € (+13 €) / 244,04 € | +0,66 € (+0,3 %) | +0,84 € (+0,3 %) |
| Semaine 17 au 24/07/2027, haute | 950,95 € (866,25 €) | 1 091 € (barré 1 958 €) / 1 058,40 € / 884,40 € | 1 097,49 € / 1 027,95 € (+13 €) / 868,62 € | +18,15 € (+2,1 %) | +2,37 € (+0,3 %) |

### La Granja (8 adultes)

| Dates testées | GuestFlow direct (cible nette) | Booking affiché / héb. / net | Airbnb affiché / héb. / net | Écart net Booking | Écart net Airbnb |
| --- | --- | --- | --- | --- | --- |
| Week-end très basse, 15 au 17/01/2027 | 638,00 € (576,00 €) | 709 € / 690,00 € / 576,56 € | 861 € / 682,00 € (+122 € ménage) / 576,29 € (1) | +0,56 € (+0,1 %) | +0,29 € (+0,1 %) |
| Week-end moyenne, 21 au 23/05/2027 | 668,00 € (604,00 €) | 743 € / 724,00 € / 604,97 € | 896,58 € / 716,00 € (+122 €) / 605,02 € | +0,97 € (+0,2 %) | +1,02 € (+0,2 %) |
| Week-end septembre, 17 au 19/09/2027, moyenne | 668,00 € (604,00 €) | 743 € / 724,00 € / 604,97 € | 897 € / 716,00 € (+122 €) / 605,02 € (1) | +0,97 € (+0,2 %) | +1,02 € (+0,2 %) |
| Semaine 17 au 24/07/2027, très haute | 1 804,00 € (1 652,00 €) | 2 077 € (barré 2 146 €) / 2 009,80 € (2) / 1 679,39 € | 2 283,74 € / 1 985,34 € (+122 €) / 1 677,61 € | +27,39 € (+1,7 %) | +25,61 € (+1,6 %) |
| Nuit seule | Refusée : minimum 2 nuits | non testé | non testé | | |

(1) Détail Airbnb non affiché pour cette date : hébergement déduit de la grille (341 € ou 358 € par nuit) et du total.
(2) Hébergement déduit en retirant 67,20 € de taxe de séjour (8 personnes, 7 nuits, 1,20 €).

Abritel : aucune donnée (page bloquée par une vérification anti-robot).

## 5. Alertes plancher (L'Estiva)

**Au sens de la recette** (cible nette par séjour, dégressivité comprise) : **aucune alerte**. Toutes les combinaisons testées sont au-dessus de la cible, de 0,30 € à 18,15 €.

**Au sens littéral du prompt** (160 € nets par nuit, quel que soit le nombre de nuits), toutes les combinaisons de 2 nuits et plus passent sous 160 €, **y compris la vente directe GuestFlow** :

| Séjour | Net par nuit, Booking | Net par nuit, Airbnb | Net par nuit, direct GuestFlow |
| --- | --- | --- | --- |
| 2 nuits basse | 121,93 € | 122,02 € | 136,04 € (cible 121,60 €) |
| 2 nuits moyenne (Pentecôte) | 148,60 € | 148,35 € | 164,16 € (cible 148,20 €) |
| 7 nuits haute | 126,34 € | 124,09 € | 135,85 € (cible 123,75 €) |

Ce n'est pas un défaut des plateformes : c'est la dégressivité choisie dans la recette (24 % à 2 nuits, 45 % à 7 nuits). Les deux règles ne peuvent pas être vraies en même temps.

**Pire cas cumulé, hypothétique** : si Genius (-10 %) et le tarif mobile (-10 %) s'ajoutaient à la dégressivité, un week-end basse sur Booking tomberait à 236,39 € d'hébergement, soit 197,53 € nets (98,77 € par nuit, 45,67 € sous la cible). Aucune de ces deux réductions n'est visible sur la page publique (consultée sans compte) ; leur absence n'est pas confirmée dans l'extranet.

## 6. Promotions et réductions actives

**Booking, L'Estiva** (2 plans visibles : le moins cher, annulation gratuite 14 jours avant, et un second environ 15 % plus cher, annulation gratuite 3 jours avant)

- Réduction de durée affichée en prix barré : -24 % à 2 nuits, -32 % à 3 nuits, -44 % à 7 nuits. Elle reproduit la dégressivité de la recette (24, 33, 45 %) ; le pourcentage affiché est un peu plus bas car il est calculé sur un total qui contient la taxe, elle non remisée.
- Effet net : conforme à la cible (partie 4).

**Booking, La Granja** (1 plan visible à chaque date)

- Aucune remise à 2 nuits (conforme : la recette n'en prévoit pas).
- Semaine de juillet : environ 42 % de remise sur le prix de 7 nuits (conforme à la règle « la semaine vaut 4 nuits »), puis un prix barré de -3 % (2 146 € vers 2 077 €) que la page publique n'explique pas.

**Airbnb**

- L'Estiva : « réduction pour séjour longue durée » -24 % à 2 nuits, « réduction à la semaine » -45 %. Ménage de 13 € fondu dans le prix par nuit et non remisé.
- La Granja : réduction à la semaine -42 % (la recette dit 42,86 %, écart de 0,86 point en faveur d'Adrien). Ménage de 122 € fondu dans le prix par nuit.
- Offres « Ajoutez une nuit pour 86 € à 143 € » proposées par Airbnb : c'est l'effet de la dégressivité sur la nuit suivante, pas une promotion.

**Abritel** (vérifié le 30/11 dans l'Espace Propriétaire) : prix identiques à la grille GuestFlow à 12 %, à l'euro près ; remise semaine 42,86 % (La Granja) et 45 % (L'Estiva).

## 7. Incohérences d'options

| Option | GuestFlow | Booking | Airbnb | Constat |
| --- | --- | --- | --- | --- |
| Petit-déjeuner | 10 € par personne et par nuit (les deux) | 10 € facultatif (les deux) | non vérifié | Cohérent |
| Serviettes | Granja 8 € par personne ; Estiva offertes | non vérifié | non vérifié | Cohérent avec le prompt pour La Granja |
| Lit bébé | 5 € par séjour (option) ; ressource « Lit bébé » à 0 € | Gratuit (les deux) | non vérifié | **Incohérent** : 5 € en direct, gratuit sur Booking. Et deux objets GuestFlow qui se contredisent |
| Bain nordique | 1 h offerte ; heures suivantes 20 € (jour) ou 30 € (soir) | « bain à remous » déclaré, prix non affiché | non vérifié | Cohérent avec la décision du 23/09 ; texte « À savoir » Booking non relu |
| Ménage | Option 80 € (Granja), 30 € (Estiva, offert) ; frais Airbnb 122 € (Granja) | Aucun frais | 122 € Granja, 13 € Estiva | Conforme à la décision du 26/10. **Mais** la recette 1.2.0 de L'Estiva, qui déclare ces 13 €, n'est pas appliquée en prod (logement encore en 1.1.0, frais plateforme vides) |
| Taxe de séjour | Granja 1,20 € par personne et par nuit | 1,20 € (Granja) ; environ 4,9 % du prix (Estiva, « taxe résidentielle » à faire retirer, demande envoyée le 27/11) | Granja : 58,58 € pour 16 nuitées (3,66 €) et 176,40 € pour 56 nuitées (3,15 €) | **À vérifier sur Airbnb** : environ 2,5 à 3 fois le montant attendu |

## 8. Points non vérifiés

- **Extranet Booking** (aucune session connectée disponible) : liste exacte des promotions et de leurs dates de réservation, Genius, tarif mobile, tarifs géociblés, offres de dernière minute ou anticipées, noms des plans (« Lodgify sans annulation », « Lodgify avec annulation 3 jours »), ouverture des saisons 2027 dans le calendrier. Indices indirects : Booking est déconnecté de Lodgify depuis le 15/10/2026 (prix ressaisis à la main), et les prix publics correspondent à la grille GuestFlow à l'euro près, ce qui exclut un pilotage résiduel par Lodgify.
- **Abritel** entièrement : page publique bloquée par une vérification anti-robot. Je ne l'ai pas contournée.
- **Commission Abritel réelle** : un seul séjour encaissé, de 2025.
- **Airbnb côté hôte** : promotions actives, réduction au mois, règles de supplément voyageur.
- **La Granja, nuit seule** sur Booking et Airbnb (refus attendu, non testé).
- **Mi-saison en septembre pour L'Estiva** : la recette n'a pas de moyenne saison en septembre (basse), d'où des prix identiques à mai.
- **Synchronisation** : vérifiée côté GuestFlow seulement. Les flux iCal Booking, Airbnb et Abritel des deux logements ont tous été lus le 30/11 à 13 h 08 sans erreur ; les sources Lodgify sont arrêtées depuis le 16/10. Exemple cohérent : la nuit du 14/04/2027 est refusée sur Booking parce qu'un séjour direct (13 au 17/04) l'occupe dans GuestFlow.

## 9. Recommandations, à valider par Adrien

1. **Trancher la règle du plancher de L'Estiva** (impact le plus fort). Soit 160 € nets est la cible de la première nuit et la dégressivité s'applique (situation actuelle, toutes plateformes conformes). Soit 160 € nets par nuit est un minimum absolu, et il faut alors relever la recette (dégressivité limitée à 0 % pour 2 nuits en basse saison, par exemple) puis toutes les plateformes.
2. **Vérifier la commission Abritel** dans son back-office, puis aligner GuestFlow. À 15 % au lieu de 12 %, le prix Abritel basse saison passerait d'environ 182 € à environ 188 € pour tenir 160 € nets.
3. **Vérifier la taxe de séjour collectée par Airbnb sur La Granja** (environ 3 € par personne et par nuit au lieu de 1,20 €) : elle gonfle le prix affiché de 39 € à 109 € selon le séjour.
4. **Harmoniser le lit bébé** : gratuit partout, ou 5 € partout. Et supprimer le doublon entre l'option et la ressource.
5. **Appliquer la recette `aventura-lodge-2026` 1.2.0** à L'Estiva pour que GuestFlow connaisse les 13 € de ménage Airbnb (sans effet sur les prix par nuit, l'aperçu ne montre que ce changement).
6. **Contrôler dans l'extranet Booking** que Genius, tarif mobile et tarifs géociblés sont bien désactivés : ce sont les seules réductions capables de faire passer L'Estiva sous sa cible (partie 5).
7. **Renommer les deux plans Booking « Lodgify … »** (cosmétique, sans effet sur les prix) ; le plan « sans annulation » est d'ailleurs devenu « Flexible 14 jours » le 16/10.

## Mise à jour du 30/11 après-midi

- Commission Abritel : **12 % confirmé** sur les deux annonces. L'écart signalé plus haut venait d'une note périmée. Rien à modifier.
- Taxe de séjour Booking : La Granja à 1,20 € par personne et par nuit, L'Estiva à 5,5 % sur base hors TVA sans taxe résidentielle. Conforme au retour de l'assistance.
- Airbnb, La Granja : classement « Meublé de tourisme 3 étoiles » déclaré, et la taxe personnalisée de 1,20 € par voyageur et par nuit (Préférences, Taxes) supprimée : le voyageur la payait deux fois.
- GuestFlow : la plateforme Airbnb passe de « collectée et reversée à l'hôte » à « collectée et reversée par la plateforme ». Les séjours Airbnb ne figurent plus dans le tableau de la taxe de séjour ; celui de novembre 2026 n'en contenait aucun.
- Deux réservations Airbnb déjà confirmées portaient la taxe personnalisée : le montant reversé par Airbnb est requalifié en logement, une note du virement attendu est posée sur celle de décembre (les notes d'un séjour passé sont verrouillées).
- Lit bébé : gratuit sur Booking, 5 € ailleurs (PR #1166, livrée en 4.11.1).
- Prix et recette : inchangés, sur décision d'Adrien.

## Contrôle du 01/12

Devis public Airbnb de La Granja, 21 → 23/05/2027 (2 nuits à 419 €) : taxes de 4,80 € pour 2 adultes, 4,80 € pour 2 adultes et 2 enfants, 19,18 € pour 8 adultes (19,20 € attendus, arrondi d'Airbnb). Le 3 étoiles est pris en compte : **1,20 € par adulte et par nuit**, conforme.
