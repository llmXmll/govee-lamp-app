import { useCallback, useEffect, useState } from 'react';

import { callHub } from '@/lib/hub/mode';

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

/** Every mounted useHubSecret hears a save made through any of them (Settings' row and its editor are two). */
const hubSecretListeners = new Set<(name: SecretName, set: boolean) => void>();

/**
 * One of the Mac hub's secrets (owner only): whether it is set, and a save that hands the value to
 * the hub. The value itself never comes back. `enabled` false asks nothing (`set` stays null).
 * A save updates every useHubSecret of that name, so a row that shows the state follows its editor.
 */
export function useHubSecret(name: SecretName, enabled: boolean): { set: boolean | null; save(v: string | null): Promise<void> } {
  const [set, setSet] = useState<boolean | null>(null);

  useEffect(() => {
    if (!enabled) {
      setSet(null);
      return;
    }
    let live = true;
    callHub<boolean>('secrets.has', name)
      .then((has) => live && setSet(has === true))
      .catch(() => live && setSet(null));
    const onSaved = (changed: SecretName, isSet: boolean) => {
      if (changed === name && live) setSet(isSet);
    };
    hubSecretListeners.add(onSaved);
    return () => {
      live = false;
      hubSecretListeners.delete(onSaved);
    };
  }, [name, enabled]);

  const save = useCallback(
    async (v: string | null) => {
      const clean = v?.trim() ? v.trim() : null;
      await callHub<void>('secrets.set', name, clean);
      setSet(clean !== null);
      for (const fn of [...hubSecretListeners]) fn(name, clean !== null);
    },
    [name],
  );
  return { set, save };
}
