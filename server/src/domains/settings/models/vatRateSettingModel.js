// `app_settings.vatRate`, kept in step with the VAT period in force (finance/models/vatRegimeModel.js).

function setVatRate(db, rate) {
  db.prepare('UPDATE app_settings SET vatRate = ? WHERE id = 1').run(rate);
}

module.exports = { setVatRate };
