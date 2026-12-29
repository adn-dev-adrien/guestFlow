/** What the Studio does to a file before sending it (specs/guest-app/guest-app-estate-map.md rules 21, 22, 26). */

export const MAX_SIDE = 2400;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// An iPhone or iPad converts its HEIC photos itself, but only for a page that does not ask for HEIC.
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const PHOTO_ACCEPT = [...PHOTO_TYPES, ...(ios ? [] : ['image/heic', 'image/heif'])].join(',');
export const PHOTO_FORMATS = 'Formats acceptés : JPG, PNG ou WEBP. Une photo HEIC se convertit depuis Safari.';
export const VIDEO_TOO_HEAVY = 'Vidéo trop volumineuse (100 Mo au plus).';

const jpegOf = (source, width, height, name) => new Promise((resolve, reject) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  // JPEG has no transparency: a transparent PNG keeps a white ground.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  canvas.toBlob((blob) => (blob ? resolve(new File([blob], name, { type: 'image/jpeg' })) : reject(new Error(PHOTO_FORMATS))), 'image/jpeg', 0.86);
});

/** The photo to send: 2 400 px on its longest side at most, in a format the server takes. */
export async function preparePhoto(file) {
  const accepted = PHOTO_TYPES.includes(file.type);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    if (accepted) return file;
    throw new Error(PHOTO_FORMATS);
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (accepted && scale === 1 && file.size <= MAX_PHOTO_BYTES) return file;
    return await jpegOf(bitmap, Math.round(bitmap.width * scale), Math.round(bitmap.height * scale), `${file.name.replace(/\.\w+$/, '')}.jpg`);
  } finally {
    bitmap.close?.();
  }
}

/**
 * The picture of a video's first second, or null when the browser cannot draw it. `url` is the stored file's: the Studio's CSP
 * plays same-origin media only, never a blob.
 */
export function capturePoster(url) {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const give = (poster) => { clearTimeout(timer); video.removeAttribute('src'); resolve(poster); };
    const timer = setTimeout(() => give(null), 15000);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => give(null);
    video.onloadeddata = () => { video.currentTime = video.duration > 2 ? 1 : (video.duration || 0.2) / 2; };
    video.onseeked = () => jpegOf(video, video.videoWidth, video.videoHeight, 'affiche.jpg').then(give, () => give(null));
    video.src = url;
  });
}
