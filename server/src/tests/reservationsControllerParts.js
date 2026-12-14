// The reservations controller is split by concern (specs/tech/architecture-boundaries.md rule 9): a test that loads it
// under mocked requires has to mock every part, and to reload every part, not only the façade.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'domains', 'reservations', 'controllers');
const PARTS = fs.readdirSync(DIR).filter((f) => /^reservations(Controller|Support|Overpayment|MidStayWindow|[A-Za-z]+Controller)\.js$/.test(f)).map((f) => path.join(DIR, f));

const isControllerPart = (filename) => PARTS.includes(filename);

function forgetControllerParts() {
  PARTS.forEach((file) => { delete require.cache[file]; });
}

module.exports = { isControllerPart, forgetControllerParts, CONTROLLER_PARTS: PARTS };
