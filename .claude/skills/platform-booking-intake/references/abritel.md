# Abritel (Vrbo)

The `abritel-intake` plugin fills the fiche from the booking mail (`../plugins/abritel-intake/specs/platforms/abritel-mail-intake.md`). This page is for what
the mail does not carry — the guest's real e-mail — and for a fiche to fill or check by hand.

## Where things are (`abritel.fr`, owner area)

- The operator logs in (Expedia Group partner login, one-time code by mail). Start at `/p/properties`.
- Listings: La Granja = **2577203**, L'Estiva = **2622643**.
- `/supply/inbox` lists the bookings; the row opens `/supply/interaction?interactionId=…`, with dates, party, `HA-…` number, phone and
  **the guest's real e-mail**.
- « Consulter tous les détails de paiement » opens the money breakdown.
- The guest name is printed as typed (often LAST first). A phone may read `+330…`: drop the 0.

## Money rule (measured 2026-12-29 on fiche 22372, transfer not received yet)

Payout = « Tarifs par nuit » (and fees) − « Commission d'Abritel » (12 %). Abritel remits the tourist tax itself; « Frais de service au
voyageur » is the guest's fee to Abritel, never ours.

1. **Location (relevé)** = the nights (656,00).
2. **Options (relevé)** = « Frais de nettoyage », 0 today.
3. **Taxe de séjour** = « Taxes de séjour que nous reversons » (24,00, informational).
4. **Virement reçu (contrôle)** = « Votre paiement total » (577,28). **Not** « Paiement attendu » at the top of the page: it showed 586,48.
5. **Calculer la commission** → 78,72.

Children have no ages: enter them as « Enfants ».
