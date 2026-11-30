const express = require('express');
const sdk = require('../../sdk');

const router = express.Router();
const { contactMessageLimiter } = sdk.coreModule('rateLimiters');
const { closedWhenReadOnly } = sdk.coreModule('enforceSubscription');
const ctrl = require('../controllers/publicContactMessageController');
const proof = require('../controllers/publicChallengeController');

// specs/site/site-welcome-badges-groups-contact.md rules 28-29, 33 — its own per-visitor budget, the
// booking request's proof of work (same challenge route, same single-use check), then the controller.
router.post('/', contactMessageLimiter, closedWhenReadOnly(), proof.requireProofAlways, ctrl.create);

module.exports = router;
