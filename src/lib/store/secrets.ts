/**
 * API keys and tokens: expo-secure-store (iOS Keychain) on device, localStorage on web (screenshots
 * and UI checks only). Never in the persisted zustand store or in exports.
 * Keys are stored as `lampstudio.<name>`.
 */
import { notImplemented } from '../notImplemented';

export type SecretName = 'anthropicApiKey' | 'goveeApiKey' | 'githubToken';

/** Resolves null when the secret is not set. */
export async function getSecret(_name: SecretName): Promise<string | null> {
  return null;
}

/** Saves a secret; null or a blank string deletes it. Notifies onSecretChange listeners. */
export async function setSecret(name: SecretName, _value: string | null): Promise<void> {
  notImplemented(`setSecret(${name})`);
}

/** Called after any secret changes. Returns an unsubscribe function. */
export function onSecretChange(_fn: (name: SecretName) => void): () => void {
  return () => {};
}
