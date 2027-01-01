/** @jest-environment node */
import {
  AI_PER_HOUR,
  HUB_PORT,
  HUB_WS_PATH,
  HUB_METHODS,
  HubMessageSchema,
  OWNER_ONLY,
  PREVIEW_FPS,
  describeCall,
  MAX_RAW_BYTES,
  parseClientMessage,
} from './protocol';

describe('hub protocol', () => {
  it('exports the constants', () => {
    expect([HUB_PORT, HUB_WS_PATH, PREVIEW_FPS, AI_PER_HOUR, MAX_RAW_BYTES]).toEqual([8080, '/ws', 10, 20, 2 * 1024 * 1024]);
  });

  it('parses hello and call', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'hello', clientId: 'c1', name: 'Me' }))).toEqual({
      t: 'hello',
      clientId: 'c1',
      name: 'Me',
    });
    expect(
      parseClientMessage(JSON.stringify({ t: 'hello', clientId: 'c1', name: 'Me', pairToken: '123456' })),
    ).toMatchObject({ pairToken: '123456' });
    expect(parseClientMessage(JSON.stringify({ t: 'call', id: 3, method: 'lamp.power', args: [true] }))).toEqual({
      t: 'call',
      id: 3,
      method: 'lamp.power',
      args: [true],
    });
    expect(
      parseClientMessage(JSON.stringify({ t: 'call', id: 4, method: 'store.addProgram', args: [{}] })),
    ).not.toBeNull();
  });

  it('takes a message up to 2 MB (an iPhone export for store.importData)', () => {
    const json = JSON.stringify({ programs: [], pad: 'p'.repeat(1900 * 1024) });
    expect(parseClientMessage(JSON.stringify({ t: 'call', id: 5, method: 'store.importData', args: [json] }))).toMatchObject({
      method: 'store.importData',
    });
  });

  it('rejects bad input', () => {
    const bad = [
      '{nope',
      'null',
      JSON.stringify({ t: 'call', id: 1, method: 'lamp.explode', args: [] }),
      JSON.stringify({ t: 'call', method: 'lamp.power', args: [true] }),
      JSON.stringify({ t: 'call', id: 1, method: 'lamp.power' }),
      JSON.stringify({ t: 'call', id: 1, method: 'store.appendChat', args: [] }),
      JSON.stringify({ t: 'call', id: 1, method: 'store.setConnection', args: [] }),
      JSON.stringify({ t: 'hello', name: 'x' }),
      JSON.stringify({ t: 'other' }),
      JSON.stringify({ t: 'hello', clientId: 'c', name: 'x', pad: 'a'.repeat(2 * 1024 * 1024) }),
    ];
    for (const raw of bad) expect(parseClientMessage(raw)).toBeNull();
  });

  it('marks owner-only methods and never lists per-device ones', () => {
    expect(OWNER_ONLY.has('store.importData')).toBe(true);
    expect(OWNER_ONLY.has('secrets.set')).toBe(true);
    expect(OWNER_ONLY.has('secrets.has')).toBe(true);
    expect(OWNER_ONLY.has('lamp.power')).toBe(false);
    for (const m of ['appendChat', 'updateChat', 'clearChat', 'setConnection', 'setOnboardingDone', 'exportData']) {
      expect((HUB_METHODS as readonly string[]).includes(`store.${m}`)).toBe(false);
    }
  });

  it('validates hub messages by shape', () => {
    expect(HubMessageSchema.safeParse({ t: 'people', count: 2 }).success).toBe(true);
    expect(HubMessageSchema.safeParse({ t: 'people', count: 'x' }).success).toBe(false);
    expect(HubMessageSchema.safeParse({ t: 'result', id: 1, ok: false, error: 'no' }).success).toBe(true);
    expect(HubMessageSchema.safeParse({ t: 'activity', who: 'A', what: 'x', at: 1 }).success).toBe(true);
  });

  it('describes calls', () => {
    expect(describeCall('lamp.power', [false])).toBe('turned the lamp off');
    expect(describeCall('lamp.power', [true])).toBe('turned the lamp on');
    expect(describeCall('lamp.setBrightness', [50])).toBe('changed brightness');
    expect(describeCall('lamp.setColor', [{ r: 255, g: 0, b: 0 }])).toBe('set the colour to red');
    expect(describeCall('lamp.setColor', [{ r: 12, g: 34, b: 56 }])).toBe('changed the colour');
    expect(describeCall('lamp.setColor', ['nope'])).toBe('changed the colour');
    expect(describeCall('lamp.setWhite', [2700])).toBe('set white to 2700K');
    expect(describeCall('lamp.setSegments', [[]])).toBe('painted the lamp');
    expect(describeCall('lamp.playScene', ['x'])).toBe('played a scene');
    expect(describeCall('lamp.setMusic', [{}])).toBe('started music mode');
    expect(describeCall('player.playById', ['builtin-red-blood-moon'], 'Blood Moon')).toBe('played Blood Moon');
    expect(describeCall('player.play', [{}])).toBe('played a program');
    expect(describeCall('player.stop', [])).toBe('stopped the program');
    expect(describeCall('store.addIdea', [{}])).toBe('changed the lamp');
  });
});
