/**
 * MessagesAlert — Home line « Messages Airbnb à recopier » (the count is the card's badge) (specs/platforms/airbnb-scheduled-messages.md rule 13): an e-mail
 * template changed, so a scheduled message already pasted in Airbnb is out of date. Title, count and the lines naming the
 * property and the messages are the server's; the card only offers the way to the section.
 */
import React from 'react';
import { useNavigate } from 'react-router';
import { AttentionCard } from '../sdk';

export default function MessagesAlert({ attention }) {
  const navigate = useNavigate();
  return (
    <AttentionCard
      attention={attention}
      actions={[{ label: 'Ouvrir les messages Airbnb', primary: true, onClick: () => navigate('/parametres/plugins/airbnb-intake') }]}
    />
  );
}
