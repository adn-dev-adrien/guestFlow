// Test helper (suites-ci-e3): `node --require setup/shiftClock.cjs` with SHIFT_TO=<ISO instant> moves the process clock to that instant, still running.
const target = Date.parse(process.env.SHIFT_TO);
const off = target - Date.now();
const Real = Date;
class D extends Real {
  constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
  static now() { return Real.now() + off; }
}
global.Date = D;
