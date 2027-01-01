import { discoverLamps, isLanAvailable, probeLamp } from './discoveryApp';

jest.mock('expo-network', () => ({ getIpAddressAsync: jest.fn(async () => '0.0.0.0') }));
jest.mock('./lanShared', () => ({ getLanClient: jest.fn() }));

import { getLanClient } from './lanShared';

describe('discoveryApp (no UDP in jest)', () => {
  it('isLanAvailable false -> discoverLamps resolves [] and sends nothing', async () => {
    expect(isLanAvailable()).toBe(false);
    await expect(discoverLamps()).resolves.toEqual([]);
    expect(getLanClient).not.toHaveBeenCalled();
  });

  it('isLanAvailable false -> probeLamp resolves null without a client', async () => {
    await expect(probeLamp('192.168.1.42')).resolves.toBeNull();
    expect(getLanClient).not.toHaveBeenCalled();
  });
});
