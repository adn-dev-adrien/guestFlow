/**
 * EmailReadinessAlert — « E-mails incomplets » (specs/emails/guest-email-texts-made-simple.md rule 7): what
 * the server found missing for a stay within 14 days. Drawn by `AttentionCard` with the server's count
 * and detail (specs/planning/shell-and-home-day-first.md rule 6); « Compléter » opens « Textes des e-mails ».
 */
import React from 'react';
import { useLocation, useNavigate } from 'react-router';
import AttentionCard from './AttentionCard';
import withReturnTo from '../utils/withReturnTo';

export default function EmailReadinessAlert({ attention }) {
  const navigate = useNavigate();
  const location = useLocation();
  return <AttentionCard attention={attention} actions={[{ label: 'Compléter', onClick: () => navigate('/settings/emails/textes', { state: withReturnTo(location) }) }]} />;
}
