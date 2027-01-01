/**
 * API keys and tokens: expo-secure-store (iOS Keychain) on device, localStorage on web (screenshots
 * and UI checks only). Never in the persisted zustand store or in exports.
 * Keys are stored as `lampstudio.<name>`.
 */
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type SecretName = 'anthropicApiKey' | 'goveeApiKey' | 'githubToken';

const keyOf = (name: SecretName) => `lampstudio.${name}`;
const cache = new Map<SecretName, string | null>();
const listeners = new Set<(name: SecretName) => void>();

const isWeb = () => Platform.OS === 'web';

/** Resolves null when the secret is not set. */
export async function getSecret(name: SecretName): Promise<string | null> {
  if (cache.has(name)) return cache.get(name) ?? null;
  try {
    const value = isWeb()
      ? globalThis.localStorage?.getItem(keyOf(name)) ?? null
      : await SecureStore.getItemAsync(keyOf(name));
    cache.set(name, value);
    return value;
  } catch {
    return null;
  }
}

/**
 * Saves a secret; null or a blank string deletes it. Notifies onSecretChange listeners once the
 * write succeeded. Rejects when the Keychain (or localStorage) write fails: nothing is cached then,
 * so getSecret keeps giving the stored value and the caller shows the error.
 */
export async function setSecret(name: SecretName, value: string | null): Promise<void> {
  const clean = value?.trim() ? value.trim() : null;
  if (isWeb()) {
    if (clean === null) globalThis.localStorage?.removeItem(keyOf(name));
    else globalThis.localStorage?.setItem(keyOf(name), clean);
  } else if (clean === null) {
    await SecureStore.deleteItemAsync(keyOf(name));
  } else {
    await SecureStore.setItemAsync(keyOf(name), clean);
  }
  cache.set(name, clean);
  listeners.forEach((fn) => fn(name));
}

/** Called after any secret changes. Returns an unsubscribe function. */
export function onSecretChange(fn: (name: SecretName) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
