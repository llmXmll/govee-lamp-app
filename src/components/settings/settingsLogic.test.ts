import { INITIAL_STATUS } from '@/lib/lamp/service';

import { engineSummary, lampSummary, runSecretSave } from './settingsLogic';

describe('lampSummary', () => {
  const connection = { ip: '192.168.1.42', device: null, sku: null, lastSeenAt: null, useHub: true, hubAddress: null, directArmed: false };
  it('shows the LAN lamp as connected', () => {
    expect(lampSummary({ ...INITIAL_STATUS, kind: 'lan', connected: true }, connection)).toEqual({
      subtitle: 'LAN · 192.168.1.42',
      value: 'Connected',
      tone: 'ok',
    });
  });
  it('shows the demo lamp, connecting and errors', () => {
    expect(lampSummary({ ...INITIAL_STATUS, kind: 'demo', connected: true }, connection).value).toBe('Demo');
    expect(lampSummary({ ...INITIAL_STATUS, connecting: true }, connection)).toMatchObject({ value: 'Connecting…', tone: 'busy' });
    expect(lampSummary({ ...INITIAL_STATUS, error: 'No lamp found' }, connection)).toMatchObject({ value: 'Error', subtitle: 'No lamp found', tone: 'error' });
    expect(lampSummary(INITIAL_STATUS, { ...connection, ip: null })).toMatchObject({ value: 'Not connected', subtitle: 'Tap to set up', tone: 'off' });
  });
});

describe('runSecretSave', () => {
  it('resolves ok when the save resolves', async () => {
    await expect(runSecretSave(async () => {})).resolves.toEqual({ ok: true });
  });
  it('turns a rejected save into an error for the row (never throws)', async () => {
    await expect(runSecretSave(async () => Promise.reject(new Error('Keychain locked')))).resolves.toEqual({
      ok: false,
      error: 'The key was not saved: Keychain locked',
    });
    await expect(runSecretSave(async () => Promise.reject('boom'))).resolves.toEqual({ ok: false, error: 'The key was not saved.' });
  });
});

describe('engineSummary', () => {
  const custom = { id: 'c1', name: 'Velvet', rateHz: 30, softness: 35, speed: 80 };
  it('names the profile the engine matches, built in or custom, else Custom', () => {
    expect(engineSummary({ engine: { rateHz: 40, softness: 0, speed: 100 }, engineProfiles: [] })).toBe('Sharp');
    expect(engineSummary({ engine: { rateHz: 40, softness: 70, speed: 100 }, engineProfiles: [] })).toBe('Soft');
    expect(engineSummary({ engine: { rateHz: 30, softness: 35, speed: 80 }, engineProfiles: [custom] })).toBe('Velvet');
    expect(engineSummary({ engine: { rateHz: 31, softness: 35, speed: 80 }, engineProfiles: [custom] })).toBe('Custom');
  });
});
