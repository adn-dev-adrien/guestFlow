// specs/guest-app/guest-app-estate-map.md rules 25, 26 — a video sent with the poster of its first second; a refusal is shown.
import { expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VideoEditor from '../components/blockEditors/VideoEditor';
import { renderEditor } from './mediaHost';

const clip = new File(['v'], 'drone.mp4', { type: 'video/mp4' });
const input = (container) => container.ownerDocument.querySelector('input[accept^="video"]');

it('keeps the video and its poster, or says why it was refused', async () => {
  const uploadVideo = vi.fn()
    .mockRejectedValueOnce(new Error('Cette vidéo n’est pas en H.264.'))
    .mockResolvedValueOnce({ video: { id: 4 }, posterId: 5 });
  const onData = vi.fn();
  const { container } = renderEditor(VideoEditor, { mediaId: null }, { uploadVideo }, onData);
  await userEvent.upload(input(container), clip);
  expect(await screen.findByText('Cette vidéo n’est pas en H.264.')).toBeInTheDocument();
  await userEvent.upload(input(container), clip);
  await waitFor(() => expect(onData).toHaveBeenLastCalledWith({ mediaId: 4, posterId: 5 }));
});
