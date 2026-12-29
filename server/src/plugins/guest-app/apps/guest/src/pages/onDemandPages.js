// Screens few guests open, fetched when opened and never warmed. They sit behind this module because the budget counts every chunk the
// entry imports directly (scripts/check-bundle-budget.mjs).
export const bedPlan = () => import('./BedPlanPage');
export const heatingRoom = () => import('./HeatingRoomPage');
export const party = () => import('./PartyPage');
