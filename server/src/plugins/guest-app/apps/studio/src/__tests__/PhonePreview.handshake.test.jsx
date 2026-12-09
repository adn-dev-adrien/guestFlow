// specs/guest-app/guest-app-studio-subject-interface.md rule 23 — a phone frame of another build reloads itself and says « ready » again: the Studio sends it the
// model again, so the phone is never left empty after an update (the #1262 symptom).
import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PhonePreview, { MESSAGE_SOURCE } from '../components/PhonePreview';

const MODEL = { kind: 'home', tiles: [], tabs: [] };

const sayReady = () => act(() => {
  window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { source: MESSAGE_SOURCE, ready: true } }));
});

describe('PhonePreview — the ready handshake', () => {
  it('posts the model on every « ready », not only on the first one', () => {
    const { container } = render(<PhonePreview model={MODEL} title="Aperçu · La Granja" lang="fr" onLang={() => {}} />);
    const frameWindow = container.querySelector('iframe').contentWindow;
    const posted = vi.spyOn(frameWindow, 'postMessage');
    sayReady();
    expect(posted).toHaveBeenCalledTimes(1);
    sayReady();
    expect(posted).toHaveBeenCalledTimes(2);
    expect(posted.mock.calls[1][0]).toMatchObject({ source: MESSAGE_SOURCE, model: MODEL });
  });
});
