// specs/guest-app/guest-app-estate-map.md rules 21, 22 — several photos dropped make several portraits; one failure loses none of the others.
import { expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import PortraitsEditor from '../components/blockEditors/PortraitsEditor';
import { photo, renderEditor } from './mediaHost';

it('one portrait per dropped photo, the refused file named', async () => {
  let id = 0;
  const upload = vi.fn(async (file) => {
    if (file.name === 'bad.jpg') throw new Error('Photo trop volumineuse.');
    id += 1;
    return { id };
  });
  const onData = vi.fn();
  renderEditor(PortraitsEditor, { items: [] }, { upload }, onData);
  fireEvent.drop(screen.getByRole('button', { name: 'Ajouter des photos' }).parentElement, { dataTransfer: { files: [photo('a.jpg'), photo('bad.jpg'), photo('c.jpg')] } });
  await waitFor(() => expect(onData).toHaveBeenLastCalledWith({ items: [{ mediaId: 1, name: '' }, { mediaId: 2, name: '' }] }));
  expect(screen.getByText('bad.jpg : Photo trop volumineuse.')).toBeInTheDocument();
  expect(screen.getAllByLabelText('Nom')).toHaveLength(2);
});
