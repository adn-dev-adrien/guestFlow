# Une tâche « démarrer » la veille pour une ressource à chauffer

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-hourly-resources`: rules 1-8 |
| **Branch** | `feature/resource-ignition-task` _(user-managed)_ |
| **Created** | 2026-08-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | [hourly-resource-quantity-and-sas-scheduling.md](hourly-resource-quantity-and-sas-scheduling.md) §3.3, [resource-hourly-scheduling.md](https://github.com/adn-dev-adrien/guestflow-plugin-hourly-resources/blob/main/specs/resources/resource-hourly-scheduling.md) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths refreshed to the current plugin layout (linen/sas/hourly-resources plugins, .jsx files); no behaviour change found.

---

## 1. Context

Le bain nordique met des heures à monter en température : la ressource porte déjà ce délai
(`resources.heatUpMinutes`, « Montée en chauffe ») et le SAS d'arrivée s'en sert pour n'offrir que des
créneaux réellement chauds. Mais **personne ne rappelle d'allumer**. Une séance à 9 h avec 8 h de chauffe
doit être démarrée **la veille à 1 h du matin** — autant dire que si le planning ne le dit pas la veille,
c'est raté.

Issue **#13** : *« Pour une ressource complexe, pour par exemple le bain nordique il faut le démarrer 8 h
avant. Donc si nous avons au moins une réservation un matin, il faut ajouter une tâche dans planning pour
démarrer le bain nordique la veille. En revanche si la réservation est l'après-midi ce n'est pas
nécessaire car on le démarre le matin même. »*

## 2. Goal

Le planning porte, **le jour où il faut allumer**, une tâche « Démarrer <la ressource> » pour chaque
séance qui ne peut pas être chauffée le jour même.

## 3. Functional rules

9. **Une séance qui chauffe ou qui est allumée ne se déplace plus** _(2026-11-29, décision d'Adrien, bath-slots-8 renversé ; ajoute la règle, ne remplace pas
   les règles 6 et 8)_. Le changement de **jour** ou d'**heure de début** d'une séance de bain est **signalé** _(2026-12-03, `specs/guest-app/guest-bath-session-move.md` règle 8 : prévenu, jamais refusé — la première réponse est le 409, l'enregistrement confirmé avec `confirmHeatingMove: true` passe, la coche « Démarrer » reste le même jour et s'efface un autre jour)_ dès que (a) son heure d'allumage — le début de la
   séance moins la montée en chauffe de la ressource (`resources.heatUpMinutes`), à l'heure de Paris — est passée, **ou** (b) sa tâche « Démarrer » est cochée,
   même bien avant cette heure. Une montée en chauffe de 0 donne l'heure de début. Vaut pour les séances de séjour (`reservation_resources.sessions`) **et**
   pour les réservations hors séjour (`resource_bookings`), sur **tous** les chemins qui déplacent : la sauvegarde de la fiche, le sas d'arrivée
   (« Planifier »), la mise à jour d'une réservation hors séjour (opérateur, planning des ressources — tout appelant de `update`). Le serveur est l'autorité :
   409 `SESSION_MOVE_LOCKED`, « Le bain est déjà en chauffe : l'heure ne peut plus être changée. ». Retirer ou annuler une séance **n'est pas** un déplacement :
   inchangé. Une autre modification (notes, client, durée à début égal) n'est pas non plus un déplacement.
   - *Fiche et sas (séances de séjour)* : l'ancienne liste est celle de la base : seules les coches et l'horloge **enregistrées** décident ; une coche ou une montée en
     chauffe postée ne lève jamais un verrou (elle ne peut que durcir le refus, voir l'indice). Une séance enregistrée **verrouillée** dont le couple (jour, début)
     n'est plus dans la liste postée est un déplacement dès que la sauvegarde apporte aussi une séance qui n'était pas enregistrée, **même si une séance libre
     disparaît dans la même sauvegarde** : la nouvelle séance n'est jamais comptée comme le déplacement de la séance libre (un verrou par l'heure seule ne laisse aucune
     marque dans la liste postée : « retirer une libre et déplacer une verrouillée » ne se distingue pas de « retirer les deux et en ajouter une »). L'opérateur
     sépare alors en deux sauvegardes (retirer, puis ajouter). Retirer seule une séance verrouillée passe, comme déplacer seule une séance libre.
     **Indice d'appariement** : une séance postée qui porte la coche « Démarrer » ne peut venir que d'une séance enregistrée cochée qui a bougé ; le refus nomme alors
     d'abord la séance cochée qui disparaît. L'indice ne choisit que la séance nommée dans le refus, jamais s'il y a refus.
   - *Sas* : une séance que le sas laisse à sa place (ou rallonge à début égal) garde ses coches « préparé » et « Démarrer » (avant, le sas les réécrivait sans coche, ce qui levait le
     verrou sans que personne ne l'ait demandé).
   - *Appli séjour* : l'appli ne propose aujourd'hui aucun déplacement (règle 21 de `guest-app-bath-home-scheduling.md`). Avant d'ouvrir le changement d'une
     séance, elle demande au serveur si une séance peut encore l'être (`GET /shop/resources/:id/move-check`, règle 23 de `guest-app-bath-home-scheduling.md`) et montre sa phrase dans son
     composant d'erreur.
   La règle est un module du cœur (`utils/sessionMoveLock.js`, module `sessionMoveLock` du SDK 2.42.0) : le cœur (fiche) et les plugins
   `hourly-resources` et `guest-app` lisent le même. Tests : `session-move-lock.unit.test.js` (la règle), `session-move-lock-fiche.unit.test.js` (fiche),
   `session-move-lock-sas.unit.test.js` (sas, coches gardées), `session-move-lock-booking.unit.test.js` (hors séjour), `guest-bath-move-check.unit.test.js`
   et `HomePage.change-session-lock.test.jsx` (appli séjour).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/routes/` | — | — | (aucune — même endpoint) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/sessionMoveLock.js` | C | Règle 9, pure : `isLocked` (heure d'allumage passée ou coche posée), `firstLockedMove` / `firstLockedMoveOfLines` (la première séance verrouillée qu'une sauvegarde déplacerait), `refusalBody`. Module `sessionMoveLock` du SDK 2.42.0. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `refuseLockedSessionMove` : la sauvegarde de la fiche (409 `SESSION_MOVE_LOCKED`), après le contrôle des conflits. |
| plugin `guest-app` | `server/src/plugins/guest-app/bathPlan.js`, `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/routes/public.js` | T | `movable` (pure) et `GET /shop/resources/:id/move-check` (règle 23 de `specs/guest-app/guest-app-bath-home-scheduling.md`). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/PlanningPage.jsx` | T | Rend la carte d'allumage dans le fil du jour (thème ressource, libellé « Démarrer … »), et transmet le `kind` au toggle. |
| `client/src/services/calendarApi.js` | `client/src/services/calendarApi.js` | T | `setPlanningResourceCardDone` transmet `bookingId`, et désormais `lineId` (règle 85). |
| appli séjour | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/services/api.js` | T | « Changer une séance » interroge `moveCheck` avant d'ouvrir les contacts ; refus dans `ErrorAlert`. |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
