import { useContext, useState } from 'react';
import { MediaContext } from '../components/MediaDialog';

/**
 * Several photos sent one after the other: `progress` (« 2 / 5 ») while it runs, one line per file that failed, and the photos that
 * went through handed to `onDone` even when others failed.
 */
export function useUploads(onDone) {
  const { upload } = useContext(MediaContext);
  const [progress, setProgress] = useState(null);
  const [errors, setErrors] = useState([]);
  const send = async (files) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    setErrors([]);
    const done = [];
    const failed = [];
    for (const [index, file] of list.entries()) {
      setProgress({ done: index, total: list.length });
      try {
        done.push(await upload(file));
      } catch (error) {
        failed.push(`${file.name} : ${error.message}`);
      }
    }
    setProgress(null);
    setErrors(failed);
    if (done.length) onDone(done);
  };
  return { send, progress, errors };
}
