/**
 * Toast — one short confirmation at the bottom (« Copié »), gone after 2.4 s; announced politely.
 *
 * `ToastProvider` around the app, `useToast()(text, icon?)` anywhere (`icon`: an `Icon` name, `check` by default — `clock` for « not yet »).
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Icon from './Icon';

const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const text = toast && toast.text;
  const timer = useRef(null);
  const show = useCallback((next, icon = 'check') => {
    setToast({ text: next, icon });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 2400);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="sr-only">{text || ''}</div>
      {text ? <div className="toast" aria-hidden="true"><Icon name={toast.icon} />{text}</div> : null}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
