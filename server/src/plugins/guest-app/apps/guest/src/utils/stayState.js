import { device } from '../services/device';

/** Rules 9c-9d of specs/guest-app/guest-app-feedback-4-14.md — a visitor session opened from the link of a stay whose window has closed. */
export const hasEnded = (me) => Boolean(me) && me.mode === 'visitor' && (me.demo ? Boolean(me.ended) : Boolean(device.get('ended')));
