// Shared by the app-link suites (specs/guest-app/guest-app-link-email.md): « Envoyer par e-mail » is clicked once the panel has its link and the button is live, so a slow
// runner never clicks the button while it still waits for the link (aria-disabled), which would send nothing. Not a test file.
import { fireEvent, screen, waitFor } from '@testing-library/react';

export async function clickSendWhenReady() {
  const button = await screen.findByRole('button', { name: 'Envoyer par e-mail' });
  await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.click(button);
  return button;
}
