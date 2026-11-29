// specs/reservations/domain-privatization.md rule 12bis — the fiche's turnover hint treats a « Bloqué seulement » hold
// (occupied === false) like the server: no cleaning window, so it never refuses a save the server accepts.
import { computeTimeConflict } from '../reservationTimeConflict';

// date-literal-ok: pure function of the given strings, nothing compares them with today
const form = (over) => ({ startDate: '2030-05-10', endDate: '2030-05-12', checkInTime: '11:00', checkOutTime: '15:00', ...over });
// date-literal-ok: pure function of the given strings, nothing compares them with today
const held = (over) => ({ id: 1, startDate: '2030-05-07', endDate: '2030-05-10', checkInTime: '16:00', checkOutTime: '10:00', ...over });

test('a blocked-only hold ending on the arrival day leaves a 11:00 arrival alone', () => {
  expect(computeTimeConflict({ form: form(), others: [held({ occupied: false })], cleaning: 3 }).message).toBe('');
});

test('a blocked-only hold starting on the departure day leaves a 15:00 departure alone', () => {
// date-literal-ok: pure function of the given strings, nothing compares them with today
  const others = [held({ occupied: false, startDate: '2030-05-12', endDate: '2030-05-14' })];
  expect(computeTimeConflict({ form: form(), others, cleaning: 3 }).message).toBe('');
});

test('an occupied hold still demands the cleaning window', () => {
  expect(computeTimeConflict({ form: form(), others: [held({ occupied: true })], cleaning: 3 }).arrivalMessage).toMatch(/13:00/);
  expect(computeTimeConflict({ form: form(), others: [held()], cleaning: 3 }).arrivalMessage).toMatch(/13:00/);
});

test('a blocked-only hold does not shadow a real neighbour ending the same day', () => {
  const others = [held({ id: 1, occupied: false }), held({ id: 2 })];
  expect(computeTimeConflict({ form: form(), others, cleaning: 3 }).arrivalMessage).toMatch(/13:00/);
});
