import { useCallback, useEffect, useState } from 'react';

import { getSecret, onSecretChange, setSecret, type SecretName } from '../lib/store/secrets';

/** Reads one secret and keeps it in sync with changes made anywhere in the app. */
export function useSecret(name: SecretName): {
  value: string | null;
  loading: boolean;
  save(v: string | null): Promise<void>;
} {
  const [value, setValue] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    const load = () =>
      getSecret(name).then((v) => {
        if (live) {
          setValue(v);
          setLoading(false);
        }
      });
    load();
    const off = onSecretChange((changed) => {
      if (changed === name) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [name]);

  const save = useCallback((v: string | null) => setSecret(name, v), [name]);
  return { value, loading, save };
}
