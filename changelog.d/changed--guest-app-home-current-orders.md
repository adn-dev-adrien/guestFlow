- **Guest app — « Commandes en cours » only while something is pending.** The home's row now shows only an order
  waiting for its payment or for a delivery (a staff-prepared article not yet delivered, a breakfast still to come).
  A booked nordic bath no longer shows there: its card already sits just above. `GET /orders` gives each order an
  `inProgress` flag decided by the server (specs/guest-app/guest-app.md rule 38bis).
