// specs/plugins/plugin-removal-resilience.md rule 11 — an insurance subscription of the direct stay a cached premium and a commission movement.
module.exports = {
  seed(db, { stays }) {
    db.prepare(`INSERT INTO meetch_subscriptions (reservationId, environment, status, meetchReference, premiumAmount, billedAmount)
      VALUES (?, 'preprod', 'active', 'REMOVAL01', 24, 30)`).run(stays.direct.id);
    db.prepare("INSERT INTO meetch_price_cache (environment, productId, amountCents, premium, fetchedAt) VALUES ('preprod', 'prod_removal', 100000, 24, datetime('now'))").run();
    db.prepare("INSERT INTO meetch_commissions (reservationId, meetchReference, date, amountCents, ratePercent) VALUES (?, 'REMOVAL01', date('now'), 660, 30)").run(stays.direct.id);
  },
};
