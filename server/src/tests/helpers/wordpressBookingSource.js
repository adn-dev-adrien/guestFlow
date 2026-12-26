'use strict';
// The booking block is one script plus three parts moved out of it unchanged (no source file above 1 500 lines, architecture-boundaries rule 9):
// a static test that looks for a line of the block reads them together.
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking');
const PARTS = ['assets/booking-start-parts.js', 'assets/booking-options-parts.js', 'assets/booking-extras-parts.js'];

/** blocks/booking/view.js followed by its parts, as one text. */
const bookingViewSource = () => [path.join('blocks', 'booking', 'view.js'), ...PARTS].map((f) => fs.readFileSync(path.join(PLUGIN, f), 'utf8')).join('\n');

module.exports = { bookingViewSource, BOOKING_PARTS: PARTS };
