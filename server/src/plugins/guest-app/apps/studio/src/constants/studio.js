/**
 * The studio's drawing constants. Every word an operator reads comes from GuestFlow (specs/guest-app/guest-app-studio-subject-interface.md
 * rule 6); what stays here is what a renderer needs to draw a control the server does not describe.
 */

/** Monday first, as the operator reads a week; the server's keys are 0 (Sunday) to 6. The « Pratique » place dialog draws its hours with it. */
export const WEEKDAYS = Object.freeze([
  { key: '1', label: 'Lundi' }, { key: '2', label: 'Mardi' }, { key: '3', label: 'Mercredi' }, { key: '4', label: 'Jeudi' },
  { key: '5', label: 'Vendredi' }, { key: '6', label: 'Samedi' }, { key: '0', label: 'Dimanche' },
]);
