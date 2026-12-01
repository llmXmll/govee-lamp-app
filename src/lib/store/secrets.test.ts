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

  it('getSecret resolves null when SecureStore throws', async () => {
    const { ss, mod } = coldModule();
    (ss.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
    expect(await mod.getSecret('goveeApiKey')).toBeNull();
    expect(ss.getItemAsync).toHaveBeenCalledWith('lampstudio.goveeApiKey');
  });
});
