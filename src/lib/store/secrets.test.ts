import * as SecureStore from 'expo-secure-store';

import { getSecret, onSecretChange, setSecret } from './secrets';

describe('secrets', () => {
  beforeEach(async () => {
    await setSecret('anthropicApiKey', null);
    await setSecret('goveeApiKey', null);
    jest.clearAllMocks();
  });

  it('set then get returns the trimmed value', async () => {
    await setSecret('anthropicApiKey', '  sk-123  ');
    expect(await getSecret('anthropicApiKey')).toBe('sk-123');
  });

  it('set null deletes', async () => {
    await setSecret('goveeApiKey', 'abc');
    await setSecret('goveeApiKey', null);
    expect(await getSecret('goveeApiKey')).toBeNull();
  });

  it('set blank deletes', async () => {
    await setSecret('goveeApiKey', 'abc');
    await setSecret('goveeApiKey', '  ');
    expect(await getSecret('goveeApiKey')).toBeNull();
  });

  it('uses key "lampstudio.anthropicApiKey" in SecureStore', async () => {
    await setSecret('anthropicApiKey', 'k');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('lampstudio.anthropicApiKey', 'k');
  });

  it('onSecretChange is called with the name; unsubscribe stops calls', async () => {
    const fn = jest.fn();
    const off = onSecretChange(fn);
    await setSecret('githubToken', 't');
    expect(fn).toHaveBeenCalledWith('githubToken');
    off();
    await setSecret('githubToken', 'u');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  /** A fresh module instance (and mock SecureStore) with an empty cache, to exercise cold reads. */
  function coldModule() {
    let ss!: typeof SecureStore;
    let mod!: typeof import('./secrets');
    jest.isolateModules(() => {
      ss = require('expo-secure-store');
      mod = require('./secrets');
    });
    return { ss, mod };
  }

  it('cold read returns the stored value using key "lampstudio.goveeApiKey"', async () => {
    const { ss, mod } = coldModule();
    await ss.setItemAsync('lampstudio.goveeApiKey', 'cold');
    expect(await mod.getSecret('goveeApiKey')).toBe('cold');
    expect(ss.getItemAsync).toHaveBeenCalledWith('lampstudio.goveeApiKey');
  });

  it('setSecret rejects when the Keychain write rejects, keeps the old value (nothing cached) and notifies no one', async () => {
    const { ss, mod } = coldModule();
    await mod.setSecret('goveeApiKey', 'old');
    const fn = jest.fn();
    mod.onSecretChange(fn);
    (ss.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));

    await expect(mod.setSecret('goveeApiKey', 'new')).rejects.toThrow('locked');
    expect(await mod.getSecret('goveeApiKey')).toBe('old');
    expect(fn).not.toHaveBeenCalled();

    // a cold read after the failure asks the Keychain again: still the old value
    (ss.getItemAsync as jest.Mock).mockClear();
    const again = coldModule();
    expect(await again.mod.getSecret('goveeApiKey')).toBe('old');
  });

  it('setSecret(null) rejects when the Keychain delete rejects and the value stays', async () => {
    const { ss, mod } = coldModule();
    await mod.setSecret('goveeApiKey', 'keep');
    (ss.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
    await expect(mod.setSecret('goveeApiKey', null)).rejects.toThrow('locked');
    expect(await mod.getSecret('goveeApiKey')).toBe('keep');
  });

  it('getSecret resolves null when SecureStore throws', async () => {
    const { ss, mod } = coldModule();
    (ss.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
    expect(await mod.getSecret('goveeApiKey')).toBeNull();
    expect(ss.getItemAsync).toHaveBeenCalledWith('lampstudio.goveeApiKey');
  });
});
