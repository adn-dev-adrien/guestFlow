/**
 * PrepaidBadges — what paid a stay or a session in advance, « Bon cadeau · 120 € » (specs/gift-vouchers/voucher-paid-badge.md).
 * One read-only success `StatusBadge` per entry; the server wrote every `text`. Renders nothing when empty.
 *
 * Props:
 *   prepaid?: Array<{ label: string, amountCents: number, text: string }>
 */
import React from 'react';
import StatusBadge from './StatusBadge';

export default function PrepaidBadges({ prepaid }) {
  return (prepaid || []).map((badge) => <StatusBadge key={badge.label} status="success" label={badge.text} />);
}
