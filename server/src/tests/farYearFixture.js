// A year far enough ahead that a stay in it is never past, and inside the date horizon (today + 5 years,
// specs/tech/reservations-backend-mvc.md rule 13): three or four years from now, never a leap year, so a fixed
// month-day keeps its night count. The suites that wrote 2099 as « the far future » write this instead.
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const thisYear = new Date().getFullYear();
const FAR_YEAR = isLeap(thisYear + 3) ? thisYear + 4 : thisYear + 3;

// The external grid sells no weekend evening, so a fixture that books an evening needs a weekday that stays one
// whatever the year: the first Tuesday on or after 10 February, and the day before / after it (Monday / Wednesday).
const pad = (n) => String(n).padStart(2, '0');
function farDay(delta = 0, year = FAR_YEAR) {
  const first = new Date(Date.UTC(year, 1, 10));
  const toTuesday = (2 - first.getUTCDay() + 7) % 7;
  const day = new Date(Date.UTC(year, 1, 10 + toTuesday + delta));
  return `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`;
}

module.exports = { FAR_YEAR, farDay };
