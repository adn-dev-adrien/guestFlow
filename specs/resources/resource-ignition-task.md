# Une tâche « démarrer » la veille pour une ressource à chauffer

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/resource-ignition-task` _(user-managed)_ |
| **Created** | 2026-08-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | [hourly-resource-quantity-and-sas-scheduling.md](hourly-resource-quantity-and-sas-scheduling.md) §3.3, [resource-hourly-scheduling.md](resource-hourly-scheduling.md) |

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

1. **Heure d'allumage** d'une séance qui démarre à `S` le jour `D` : `S − allumage conseillé`, c'est-à-dire
   `ignitionLeadMinutes` de la ressource ou, s'il est vide, `heatUpMinutes` (`resource-advised-ignition` rules 1-2).
   Le délai vient de la ressource — rien n'est codé en dur : une ressource sans montée en chauffe (`0`, le défaut)
   n'engendre jamais de tâche.
2. **La tâche n'existe que si l'allumage n'est pas faisable dans la journée de travail.** La journée de
   l'exploitant commence à **08:00** : un allumage calculé avant cette heure n'est pas « le matin même »,
   il se fait la veille au soir.
   - Séance à **9 h** avec 8 h de chauffe → allumage à **01:00**, en pleine nuit → **tâche la veille**,
     placée **en fin de journée** (le créneau sans heure du planning, donc le soir).
   - Séance à **6 h** → allumage à **22:00 la veille** → tâche la veille, **à 22:00**, à sa place dans le
     fil de la soirée.
   - Séance à **17 h** → allumage à **09:00 le jour même** → **aucune tâche** : on l'allume le matin
     même, comme le dit l'issue.
3. **Une ressource encore chaude n'est pas rallumée.** Si une autre séance de la même ressource se
   termine dans les `heatRetentionMinutes` qui précèdent le début de la séance, la ressource est encore
   en température (le « hot path » du modèle thermique) : pas de tâche. Sinon la carte réclamerait un
   feu inutile après une soirée d'utilisation.
4. **La tâche est une carte de planning comme les autres** : même thème « ressource », placée à son
   heure d'allumage dans le fil chronologique de sa journée — ou **en fin de journée** quand l'allumage
   tombe dans la nuit qui suit — avec sa **coche**, donc comptée dans le compteur de tâches du jour
   ([planning-day-task-count.md](../planning/planning-day-task-count.md)).
5. **Libellé** : « Démarrer <nom de la ressource> », suivi du client et du logement de la séance, et de
   la séance qu'elle prépare : « pour demain 09:00 » (ou « dans 2 jours » au-delà).
6. **La coche est indépendante** de celle de la séance : allumer la veille et préparer le lendemain sont
   deux gestes. Elle est stockée dans la séance elle-même (`ignitionDone`), donc suit la séance quand
   elle est déplacée ou supprimée _(2026-11-29 : une séance cochée ne se déplace plus, règle 9)_.
7. **Une séance déplacée ou supprimée emporte sa tâche** : les cartes sont dérivées des séances à chaque
   lecture, jamais stockées à part.

8. **Les réservations hors séjour portent la même tâche** _(2026-11-29, décision d'Adrien, RL3-3 ; remplace
   l'ancienne exclusion du §8)_. Une réservation de ressource hors séjour (`resource_bookings` : le site,
   « Mon bain », l'opérateur) d'une ressource à carte de planning reçoit la tâche « Démarrer » selon les
   règles 1 à 3, avec `bookingId` à la place de la séance. Les séances de séjour et les réservations
   hors séjour d'une même ressource sont les unes pour les autres des « séances voisines » de la
   règle 3, dans les deux sens. La coche est stockée sur la réservation (`resource_bookings.ignitionDoneAt`,
   NULL = non faite ; migration `resource_bookings_ignition_done_v15`, idempotente) ; `POST …/done`
   accepte `{ bookingId, done, kind: 'ignition' }`. _(2026-11-29, décision d'Adrien, bath-slots-8 — remplace la phrase de #1143, « la coche suit la réservation : déplacer sa date ou son heure ne la
   remet pas à zéro »)_ Une réservation dont la coche est posée ne peut plus être déplacée (règle 9) : il n'y a donc rien à remettre à zéro ni à reporter. Une réservation « absente » (`noShowAt`) n'a pas de
   tâche. Tests : `resource-ignition-outside-booking.unit.test.js`, `planningDays.outside-ignition.test.js`.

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

**Edge cases:**
- `heatUpMinutes = 0` (toute ressource non thermique) → aucune tâche, comportement inchangé.
- Allumage tombant deux jours avant (chauffe > 24 h) → la tâche est posée le jour calculé, à son heure.
- **08:00 est une constante du modèle**, documentée ici : si l'exploitation change d'horaires, elle
  deviendra un réglage — pas la peine d'un écran pour un seuil qui n'a jamais bougé.
- Deux séances le même matin → une seule tâche : la seconde est couverte par la rétention (rule 3).
- Une séance déjà cochée « préparé » garde sa tâche d'allumage telle quelle (les deux coches sont
  indépendantes).

---

## 4. Architecture

> **Fat backend.** Le calcul (heure d'allumage, jour antérieur, rétention) est fait par le modèle des
> cartes ; le client rend une carte de plus dans le flux du jour.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/models/` | `server/src/plugins/hourly-resources/planningCardsModel.js` | T | Lit `heatUpMinutes` / `heatRetentionMinutes` (colonnes gardées) ; émet, en plus de la carte de séance, une carte `kind: 'ignition'` sur le jour d'allumage quand il est antérieur et que la ressource est froide ; `setSessionDone` accepte la coche `ignitionDone`. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/controller.js` | T | Le toggle (`setResourceCardDone`, `POST /api/planning/resource-cards/done`) transporte le `kind` pour viser la bonne coche. *Passé dans le plugin ; était `server/src/domains/calendar/controllers/planningController.js`.* |
| `server/src/domains/reservations/routes/` | — | — | (aucune — même endpoint) |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/planningCardsModel.js` | T | `bookingRows` ; cartes d'allumage et voisines des réservations hors séjour ; `setBookingIgnitionDone` (règle 8). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/controller.js` | T | Branche `bookingId` de `setResourceCardDone` (validation, 404). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/migrations.js` | T | v15 : colonne `resource_bookings.ignitionDoneAt`. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/sessionMoveLock.js` | C | Règle 9, pure : `isLocked` (heure d'allumage passée ou coche posée), `firstLockedMove` / `firstLockedMoveOfLines` (la première séance verrouillée qu'une sauvegarde déplacerait), `refusalBody`. Module `sessionMoveLock` du SDK 2.42.0. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `refuseLockedSessionMove` : la sauvegarde de la fiche (409 `SESSION_MOVE_LOCKED`), après le contrôle des conflits. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/bookingsModel.js` | T | `update` : refuse un nouveau jour ou un nouveau début d'une réservation hors séjour verrouillée (règle 9). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/schedulingModel.js`, `server/src/plugins/hourly-resources/sasStep.js` | T | `lockedMove` ; `validate` du sas refuse le déplacement (409 `SESSION_MOVE_LOCKED`) ; `write` garde les coches d'une séance laissée à sa place. |
| plugin `guest-app` | `server/src/plugins/guest-app/bathPlan.js`, `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/routes/public.js` | T | `movable` (pure) et `GET /shop/resources/:id/move-check` (règle 23 de `specs/guest-app/guest-app-bath-home-scheduling.md`). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/PlanningPage.jsx` | T | Rend la carte d'allumage dans le fil du jour (thème ressource, libellé « Démarrer … »), et transmet le `kind` au toggle. |
| plugin `hourly-resources` | `client/src/plugins/hourly-resources/planningDays.js` | T | Clé de carte `ign-b<bookingId>-<start>` pour une réservation hors séjour. |
| plugin `hourly-resources` | `client/src/plugins/hourly-resources/PlanningResourceCard.jsx` | T | Coche par `bookingId` ; le clic d'une carte hors séjour ouvre la réservation (jamais « ouvrir la fiche null »), inerte sans droit d'ouverture. |
| `client/src/services/calendarApi.js` | `client/src/services/calendarApi.js` | T | `setPlanningResourceCardDone` transmet `bookingId`, et désormais `lineId` (règle 85). |
| appli séjour | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/services/api.js` | T | « Changer une séance » interroge `moveCheck` avant d'ouvrir les contacts ; refus dans `ErrorAlert`. |

### 4.3 API contract

`GET /api/planning/resource-cards` — chaque item gagne `kind: 'session' | 'ignition'` ; une carte
d'ignition porte en plus `cardDate` (le jour où elle s'affiche), `ignitionAt` (l'heure d'allumage
calculée), `dayOffset` (combien de jours la séparent de la séance), `sessionDate` / `sessionStart`, et
sa propre coche. `time` est `null` quand l'allumage tombe dans la nuit : la carte va en fin de journée.
Pour une réservation hors séjour, l'item porte `bookingId`, avec `lineId: null` et `reservationId` = le séjour auquel la réservation est rattachée (`resource_bookings.reservationId`), ou `null` si elle n'en a pas ; le client se règle sur `bookingId`.
`POST …/done` accepte `kind` (défaut `session`) et `lineId` (transmis par le client : une coche tombait
toujours sur la première ligne de la ressource, règle 85). Pour une réservation hors séjour :
`{ bookingId, done, kind: 'ignition' }` ; un `kind` autre que `ignition` donne 400 `INVALID_PAYLOAD`, une
réservation inconnue 404 `NOT_FOUND`, un `done` absent décoche.


**Règle 9.** `PUT /api/reservations/:id` répond 409 `{ error: <phrase>, code: 'SESSION_MOVE_LOCKED', session: { resourceId, date, start } }` ;
`PUT /api/resource-bookings/:id` 409 `{ error: <phrase>, code: 'SESSION_MOVE_LOCKED' }` ; le commit du sas 409 `{ error: 'SESSION_MOVE_LOCKED', message: <phrase>, session }`.
`GET /public/v1/guest/shop/resources/:id/move-check` → `{ movable: boolean, message: string | null }` (404 `ITEM_NOT_FOUND` pour une ressource que la boutique ne vend pas ;
`movable` est vrai sans séance à venir, ou dès qu'une des séances à venir n'est pas verrouillée ; `message` dans la langue du séjour).

---

## 5. Data model

La coche d'allumage d'une séance de séjour vit dans le JSON `reservation_resources.sessions`
(`{ date, start, end, done, ignitionDone }`), comme la coche de préparation. Celle d'une réservation hors
séjour vit dans `resource_bookings.ignitionDoneAt` (TEXT, NULL par défaut, règle 8).

## 6. UI / UX

Une carte « ressource » de plus, à son heure d'allumage : « **Démarrer Bain nordique** — pour 09:00 »
avec le client et le logement, et sa coche. Rien d'autre ne bouge.

## 7. Test plan

### Server unit tests (`server/src/plugins/hourly-resources/tests/resource-ignition-task.unit.test.js`, 7 tests)
- [x] Séance le matin (09:00) + 8 h de chauffe → carte la veille, en fin de journée, `ignitionAt = 01:00`.
- [x] Séance l'après-midi → aucune carte (allumage le matin même).
- [x] `heatUpMinutes = 0` → aucune carte (non-régression).
- [x] Ressource encore chaude (séance précédente dans la rétention) → aucune carte.
- [x] Allumage tombant réellement la veille au soir (séance à 06:00) → carte à 22:00, à sa place.
- [x] Chauffe > 24 h → la carte tombe deux jours avant, à son heure.
- [x] La carte n'apparaît que si son jour est dans la fenêtre demandée.
- [x] `setSessionDone({ kind: 'ignition' })` coche `ignitionDone` sans toucher `done`.

### Other tests
- `resource-ignition-outside-booking.unit.test.js` (7 tests) : migration, carte hors séjour, voisines dans les deux sens, no-show, coche.
- `resource-ignition-outside-booking.controller.unit.test.js` (4 tests) : 200, 400 `INVALID_PAYLOAD`, 404 `NOT_FOUND`.
- Règle 9 : `session-move-lock.unit.test.js` (11 tests : la règle, Paris été/hiver, appariement des séances, verrou par l'heure seule), `session-move-lock-fiche.unit.test.js` (6), `session-move-lock-sas.unit.test.js` (7), `session-move-lock-booking.unit.test.js` (8), `guest-bath-move-check.unit.test.js` (5) ; client appli séjour `HomePage.change-session-lock.test.jsx` (3).
- Client : `planningDays.outside-ignition.test.js` (1 test), `PlanningResourceCard.outside-ignition.test.jsx` (4 tests : corps `{ bookingId, done, kind }`, clic ouvre la réservation, inerte sans droit, `lineId` transmis), `api.resource-card-done.test.js` (2 tests).

### Manual UI verification
- [x] Séance du bain nordique planifiée un matin : la tâche « Démarrer » apparaît la veille dans le
      planning. Screenshot in the PR.

## 8. Out of scope

- Une tâche d'allumage **le jour même** (l'issue dit explicitement que ce n'est pas nécessaire).
- ~~Une notification push pour l'allumage~~ — levée le 2026-12-11 : voir [resource-ignition-and-session-push.md](resource-ignition-and-session-push.md) (push à l'heure d'allumage et au début de chaque séance).

## 9. Open questions

None.

**Resolved 2026-11-29 (Adrien, bath-slots-8 reversed).** Question : une séance de séjour déplacée garde-t-elle sa coche ? Réponse : on ne la déplace plus. Une
séance, de séjour comme hors séjour, dont l'heure d'allumage est passée ou dont la « Démarrer » est cochée ne change plus ni de jour ni d'heure de début (règle 9) ;
la remise à zéro de la coche au déplacement, un temps écrite pour les réservations hors séjour, est abandonnée.
