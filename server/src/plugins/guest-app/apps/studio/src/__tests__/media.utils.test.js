// specs/guest-app/guest-app-estate-map.md rule 22 — photos reduced to 2 400 px; an unreadable HEIC is refused with the accepted formats.
import { afterEach, expect, it, vi } from 'vitest';
import { PHOTO_FORMATS, preparePhoto } from '../utils/media';

afterEach(() => { vi.unstubAllGlobals(); });

it('refuses a HEIC the browser cannot read', async () => {
  vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('nope')));
  await expect(preparePhoto(new File(['x'], 'a.heic', { type: 'image/heic' }))).rejects.toThrow(PHOTO_FORMATS);
});

it('sends a large photo at 2 400 px, as a JPEG, and a small one untouched', async () => {
  const context = { fillRect: () => {}, drawImage: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function toBlob(done) { done(new Blob(['j'])); });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 4800, height: 3200 }));
  const sent = await preparePhoto(new File(['x'], 'IMG.HEIC', { type: 'image/heic' }));
  expect([sent.name, sent.type]).toEqual(['IMG.jpg', 'image/jpeg']);
  expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2400, 1600);

  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 800, height: 600 }));
  const small = new File(['x'], 'b.jpg', { type: 'image/jpeg' });
  await expect(preparePhoto(small)).resolves.toBe(small);
});
