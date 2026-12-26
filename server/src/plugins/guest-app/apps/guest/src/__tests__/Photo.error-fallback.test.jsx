// specs/guest-app/guest-app.md rule 132 (loop dec3 guest-shop-11) — a photo that fails to load gives its surface the fallback ground, never the browser's broken-image glyph.
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Photo from '../components/Photo';

describe('Photo — a failed image', () => {
  it('falls back to the placeholder ground and draws no image', () => {
    const { container, rerender } = render(<Photo src="/uploads/gone.jpg" />);
    expect(container.querySelector('img')).not.toBeNull();
    fireEvent.error(container.querySelector('img'));
    expect(container.querySelector('img')).toBeNull();
    expect(container.firstChild.className).toContain('fallback');
    rerender(<Photo src="/uploads/other.jpg" />);
    expect(container.querySelector('img')).not.toBeNull();
  });
});
