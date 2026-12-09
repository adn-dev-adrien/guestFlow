# Tour 1 — récapitulatif par secteur (audit de master a865a123a, 09/12/2026) — FINAL

| Secteur | Grave | Moyen | Faible | Corrigés | Décisions Adrien | Tour 2 |
|---|---|---|---|---|---|---|
| Bain horaire | 1 | 0 | 0 | 1 (séance hors grille gardée, nouvelle séance hors horaires refusée) | règle bath-slots-9 | oui |
| Privatisation / fiches composées | 1 | 3 | 1 | 5 (petit-déj, fermetures/réservations non-chef, horaires par défaut, remise %, specs) | remise % hors surcoût | oui |
| Finance + devis | 0 | 6 | 4 | 10 (remise séjour ×4, iCal auto, voucher domaine, forme, libellés, carte taxe, champ) | taxe au % : part nuits | oui (+ perf taxe accueil) |
| Réservations / calendrier / SAS | 0 | 3 | 2 | 5 (date tapée, historique, lien note, page bain SAS, lien expiré) | — | oui (+ warnings React) |
| Mails | 0 | 2 | 0 | 2 (renvoi créneau réel, envoi équipe par le propriétaire) | — | oui |
| Appli séjour (séjour) | 0 | 1 | 1 | 2 (heure payée en conflit, doublon accueil) | — | oui |
| Appli « Mon bain » + démo | 0 | 1 | 4 | 5 (prolonger sans boutique, ordre, textes, livraison tardive, écran de fin) | écran de fin sans barre | oui |
| Studio | 0 | 0 | 2 (+3) | 5 (390 px, adresse app, carte bain, sellableExternally, rechargement chunks) | — | oui |
| Appli séjour (maps, SW) | 0 | 0 | 2 | 2 (SW stale-while-revalidate, aperçu ?build=) + diagnostic aperçu | — | oui |
| Plugins divers | 0 | 0 | 2 (+1) | 3 (bon expiré, spec blanchisserie, téléphone carte) | — | oui (+ clé React planning) |
| Site WordPress + en ligne | 0 | 1 | 1 | 2 (bon montant libre, contact 1–99) — connecteur 1.34.1 à déployer | — | fermé |
| Rapprochement bancaire | 0 | 0 | 3 | 2 + 1 documenté | — | fermé |
| Suites + CI | 1 | 2 | 1 | intégration : 4 défauts de fusion corrigés ; 8 tests instables, traces E2E, cache npm, burn-in 2×, Node 24.23.0, Dependabot mensuel, prepush | refonte des tests (spec approuvée) | ci-stability (tests saisonniers, fichier lourd) |
| **Total** | **3** | **19** | **23 (+4)** | **tout corrigé et vérifié** | 7 décisions | 11 secteurs |

PR #1276 `loop/integration` → master (75 commits), CI surveillée, merge squash automatique.
