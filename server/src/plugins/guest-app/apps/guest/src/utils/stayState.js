import { device } from '../services/device';

/**
 * Rules 9c-9d of specs/guest-app/guest-app-feedback-4-14.md — a visitor session opened from the link of a stay whose window has closed; and, as the lodgings'
 * farewell (specs/guest-app/guest-app-bath-session-access.md rule 9bis), a « Mon bain » session in its `ended` mode.
 */
export const hasEnded = (me) => Boolean(me) && (me.mode === 'ended' || (me.mode === 'visitor' && (me.demo ? Boolean(me.ended) : Boolean(device.get('ended')))));
