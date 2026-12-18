import { useCallback, useRef, useState } from 'react';

export default function useCrudResource({ listFn, createFn, updateFn }) {
  const listRef = useRef(listFn);
  const createRef = useRef(createFn);
  const updateRef = useRef(updateFn);
  listRef.current = listFn;
  createRef.current = createFn;
  updateRef.current = updateFn;

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const lastArgsRef = useRef([]);

  const reload = useCallback(async (...args) => {
    setLoading(true);
    setError('');
    try {
      lastArgsRef.current = args;
      const data = await listRef.current(...args);
      setItems(Array.isArray(data) ? data : []);
      return data;
    } catch (e) {
      setError(e.message || 'Erreur de chargement');
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  const createItem = useCallback(async (payload, ...reloadArgs) => {
    setError('');
    const created = await createRef.current(payload);
    await reload(...(reloadArgs.length ? reloadArgs : lastArgsRef.current));
    return created;
  }, [reload]);

  const updateItem = useCallback(async (id, payload, ...reloadArgs) => {
    setError('');
    const updated = await updateRef.current(id, payload);
    await reload(...(reloadArgs.length ? reloadArgs : lastArgsRef.current));
    return updated;
  }, [reload]);

  return {
    items,
    loading,
    error,
    reload,
    createItem,
    updateItem,
  };
}
