// specs/guest-app/guest-app-estate-map.md rule 14 — the two photos of the comparison, picked among the photos of the library.
import { expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BeforeAfterEditor from '../components/blockEditors/BeforeAfterEditor';
import { renderEditor } from './mediaHost';

const media = [{ id: 1, kind: 'image', altFr: 'Ruine', width: 1600, url: '/a.webp' }, { id: 2, kind: 'video', altFr: 'Drone', url: '/v.mp4', poster: null }];

it('offers photos only and keeps each side', async () => {
  const onData = vi.fn();
  renderEditor(BeforeAfterEditor, { beforeId: null, afterId: null }, { library: media }, onData);
  await userEvent.click(screen.getAllByRole('button', { name: 'Choisir' })[0]);
  expect(screen.queryByRole('button', { name: /Drone/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /Ruine/ }));
  expect(onData).toHaveBeenLastCalledWith({ beforeId: 1, afterId: null });
});
