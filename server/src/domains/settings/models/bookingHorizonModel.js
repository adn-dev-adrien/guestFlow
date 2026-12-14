// The `bookingHorizonMonths` setting, read raw (the default and the validation live with the calendar's horizon helper).

function rawMonths(database) {
  const row = database.prepare('SELECT bookingHorizonMonths FROM app_settings WHERE id = 1').get();
  return row && row.bookingHorizonMonths;
}

module.exports = { rawMonths };
