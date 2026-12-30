// specs/guest-app/guest-app-estate-map.md rules 14, 21 — a step takes several photos at once.
import { expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TimelineEditor from '../components/blockEditors/TimelineEditor';
import { photo, renderEditor } from './mediaHost';

const step = { date: { fr: '2022' }, title: { fr: 'La dalle' }, mediaIds: [] };

it('adds the dropped photos to their step, and a step can be added', async () => {
  let id = 0;
  const upload = vi.fn(async () => ({ id: (id += 1) }));
  const onData = vi.fn();
  renderEditor(TimelineEditor, { steps: [step] }, { upload }, onData);
  fireEvent.drop(screen.getByRole('button', { name: 'Ajouter des photos' }).parentElement, { dataTransfer: { files: [photo('a.jpg'), photo('b.jpg')] } });
  await waitFor(() => expect(onData).toHaveBeenLastCalledWith({ steps: [{ ...step, mediaIds: [1, 2] }] }));
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter une étape' }));
  expect(onData.mock.lastCall[0].steps).toHaveLength(2);
});

it('photos that finish uploading find their step after another one was removed', async () => {
  let arrive;
  const upload = () => new Promise((resolve) => { arrive = () => resolve({ id: 7 }); });
  const onData = vi.fn();
  const second = { ...step, title: { fr: 'Le toit' } };
  renderEditor(TimelineEditor, { steps: [step, second, { ...step }] }, { upload }, onData);
  fireEvent.drop(screen.getAllByRole('button', { name: 'Ajouter des photos' })[1].parentElement, { dataTransfer: { files: [photo('a.jpg')] } });
  await waitFor(() => expect(arrive).toBeDefined());
  await userEvent.click(screen.getByRole('button', { name: 'Retirer l’étape 1' }));
  arrive();
  await waitFor(() => expect(onData).toHaveBeenLastCalledWith({ steps: [{ ...second, mediaIds: [7] }, step] }));
});
