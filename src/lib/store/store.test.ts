import AsyncStorage from '@react-native-async-storage/async-storage';

import type { LightProgram } from '../engine/program';
import type { Favorite } from '../lamp/actions';
import type { Panel } from '../panels/panel';
import {
  MAX_FPS,
  MIN_FPS,
  INITIAL_DATA,
  MAX_RECENT_COLORS,
  isStoreHydrated,
  onStoreHydrated,
  useAppStore,
} from './store';
import { DEFAULT_CAPABILITIES, INITIAL_CAPABILITIES, type LampCapabilities } from '../govee/capabilities';
import { MAX_FPS_RANGE, type Idea, type LampLabResult } from './types';

const s = () => useAppStore.getState();

const prog = (id: string, name = 'A'): LightProgram =>
  ({ id, name, kind: 'native', layers: [], native: { kind: 'scene', code: 1 } }) as LightProgram;
const panel = (id: string, name = 'P'): Panel => ({ id, name, sections: [] });
const fav = (id: string, name = 'F'): Favorite => ({
  id,
  name,
  action: { kind: 'power', on: true },
});
const idea = (id: string, title = 'I'): Idea => ({
  id,
  title,
  details: '',
  createdAt: 1,
  status: 'new',
  source: 'user',
});

beforeEach(async () => {
  await AsyncStorage.clear();
  useAppStore.setState(INITIAL_DATA);
});

describe('programs', () => {
  it('addProgram upserts by id', () => {
    s().addProgram(prog('p1'));
    s().addProgram({ ...prog('p1'), name: 'B' });
    expect(s().programs).toHaveLength(1);
    expect(s().programs[0].name).toBe('B');
  });
  it('updateProgram patches and stamps updatedAt', () => {
    s().addProgram(prog('p1'));
    s().updateProgram('p1', { name: 'Z', id: 'other' });
    expect(s().programs[0].id).toBe('p1');
    expect(s().programs[0].name).toBe('Z');
    expect(typeof s().programs[0].updatedAt).toBe('number');
  });
  it('deleteProgram removes only that id', () => {
    s().addProgram(prog('p1'));
    s().addProgram(prog('p2'));
    s().deleteProgram('p1');
    expect(s().programs.map((p) => p.id)).toEqual(['p2']);
  });
});

describe('panels', () => {
  it('addPanel upserts by id', () => {
    s().addPanel(panel('a'));
    s().addPanel({ ...panel('a'), name: 'B' });
    expect(s().panels).toHaveLength(1);
    expect(s().panels[0].name).toBe('B');
  });
  it('updatePanel patches and stamps updatedAt', () => {
    s().addPanel(panel('a'));
    s().updatePanel('a', { name: 'Z', id: 'other' });
    expect(s().panels[0].id).toBe('a');
    expect(s().panels[0].name).toBe('Z');
    expect(typeof s().panels[0].updatedAt).toBe('number');
  });
  it('deletePanel removes only that id', () => {
    s().addPanel(panel('a'));
    s().addPanel(panel('b'));
    s().deletePanel('a');
    expect(s().panels.map((p) => p.id)).toEqual(['b']);
  });
});

describe('favorites', () => {
  it('addFavorite upserts by id', () => {
    s().addFavorite(fav('a'));
    s().addFavorite({ ...fav('a'), name: 'B' });
    expect(s().favorites).toHaveLength(1);
    expect(s().favorites[0].name).toBe('B');
  });
  it('updateFavorite patches and keeps id', () => {
    s().addFavorite(fav('a'));
    s().updateFavorite('a', { name: 'Z', id: 'other' });
    expect(s().favorites[0]).toMatchObject({ id: 'a', name: 'Z' });
  });
  it('deleteFavorite removes only that id', () => {
    s().addFavorite(fav('a'));
    s().addFavorite(fav('b'));
    s().deleteFavorite('a');
    expect(s().favorites.map((p) => p.id)).toEqual(['b']);
  });
});

describe('ideas', () => {
  it('addIdea upserts by id', () => {
    s().addIdea(idea('a'));
    s().addIdea({ ...idea('a'), title: 'B' });
    expect(s().ideas).toHaveLength(1);
    expect(s().ideas[0].title).toBe('B');
  });
  it('updateIdea patches and keeps id', () => {
    s().addIdea(idea('a'));
    s().updateIdea('a', { title: 'Z', id: 'other' });
    expect(s().ideas[0]).toMatchObject({ id: 'a', title: 'Z' });
  });
  it('deleteIdea removes only that id', () => {
    s().addIdea(idea('a'));
    s().addIdea(idea('b'));
    s().deleteIdea('a');
    expect(s().ideas.map((p) => p.id)).toEqual(['b']);
  });
});

describe('colors, settings', () => {
  it('addRecentColor is most-recent-first, lowercase, unique, max 12', () => {
    s().addRecentColor('#FF0000');
    s().addRecentColor('#00ff00');
    s().addRecentColor('#ff0000');
    expect(s().recentColors).toEqual(['#ff0000', '#00ff00']);
    for (let i = 0; i < 20; i++) s().addRecentColor(`#0000${i.toString(16).padStart(2, '0')}`);
    expect(s().recentColors).toHaveLength(MAX_RECENT_COLORS);
  });
  it('setSettings merges', () => {
    s().setSettings({ maxFps: 5 });
    expect(s().settings).toEqual({ ...INITIAL_DATA.settings, maxFps: 5 });
  });
  it('a fresh store runs the Sharp engine with no custom profiles; setSettings cleans the engine and the profiles', () => {
    expect(s().settings.engine).toEqual({ rateHz: 40, softness: 0, speed: 100 });
    expect(s().settings.engineProfiles).toEqual([]);
    s().setSettings({ engine: { rateHz: 500, softness: 33, speed: 1 } });
    expect(s().settings.engine).toEqual({ rateHz: 40, softness: 35, speed: 25 });
    s().setSettings({ engineProfiles: [{ id: 'c1', name: ' Velvet ', rateHz: 30, softness: 35, speed: 80 }, { id: 'soft', name: 'Fake', rateHz: 30, softness: 35, speed: 80 }] });
    expect(s().settings.engineProfiles).toEqual([{ id: 'c1', name: 'Velvet', rateHz: 30, softness: 35, speed: 80 }]);
  });

  it('setSettings clamps maxFps into MAX_FPS_RANGE (1-60); a fresh store has maxFps 30', () => {
    expect(MAX_FPS_RANGE).toEqual({ min: 1, max: 60 });
    expect({ MIN_FPS, MAX_FPS }).toEqual({ MIN_FPS: MAX_FPS_RANGE.min, MAX_FPS: MAX_FPS_RANGE.max });
    expect(s().settings.maxFps).toBe(30);
    s().setSettings({ maxFps: 90 });
    expect(s().settings.maxFps).toBe(60);
    s().setSettings({ maxFps: 0 });
    expect(s().settings.maxFps).toBe(1);
    s().setSettings({ maxFps: 24 });
    expect(s().settings.maxFps).toBe(24);
    s().setSettings({ haptics: false });
    expect(s().settings).toEqual({ ...INITIAL_DATA.settings, maxFps: 24, haptics: false });
  });
  it('maxFps survives an export / import round trip up to MAX_FPS and is clamped beyond it', () => {
    expect({ MIN_FPS, MAX_FPS, defaultMaxFps: INITIAL_DATA.settings.maxFps }).toEqual({ MIN_FPS: 1, MAX_FPS: 60, defaultMaxFps: 30 });
    s().setSettings({ maxFps: 45 });
    const json = s().exportData();
    s().setSettings({ maxFps: 10 });
    expect(s().importData(json)).toEqual({ ok: true });
    expect(s().settings.maxFps).toBe(45);
    expect(s().importData(json.replace('"maxFps":45', '"maxFps":600'))).toEqual({ ok: true });
    expect(s().settings.maxFps).toBe(MAX_FPS);
    expect(s().importData(json.replace('"maxFps":45', '"maxFps":0'))).toEqual({ ok: true });
    expect(s().settings.maxFps).toBe(MIN_FPS);
  });
  it('setConnection merges', () => {
    s().setConnection({ ip: '1.2.3.4' });
    expect(s().connection).toEqual({ ...INITIAL_DATA.connection, ip: '1.2.3.4' });
  });
  it('setOnboardingDone sets the flag', () => {
    s().setOnboardingDone(true);
    expect(s().onboardingDone).toBe(true);
  });
});

describe('export / import', () => {
  it('round-trips programs, panels, favorites, ideas, settings', () => {
    s().addProgram(prog('p1'));
    s().addPanel(panel('a'));
    s().addFavorite(fav('f'));
    s().addIdea(idea('i'));
    s().setSettings({ maxFps: 7 });
    const json = s().exportData();
    useAppStore.setState(INITIAL_DATA);
    expect(s().importData(json)).toEqual({ ok: true });
    expect(s().programs.map((p) => p.id)).toEqual(['p1']);
    expect(s().panels.map((p) => p.id)).toEqual(['a']);
    expect(s().favorites.map((p) => p.id)).toEqual(['f']);
    expect(s().ideas.map((p) => p.id)).toEqual(['i']);
    expect(s().settings.maxFps).toBe(7);
  });
  it('exports no secrets and no actions', () => {
    const data = JSON.parse(s().exportData());
    expect(JSON.stringify(data)).not.toMatch(/addProgram/);
  });
  it('accepts a bare AppData object', () => {
    const r = s().importData(JSON.stringify({ ...INITIAL_DATA, programs: [prog('p9')] }));
    expect(r.ok).toBe(true);
    expect(s().programs.map((p) => p.id)).toEqual(['p9']);
  });
  it('rejects invalid JSON and leaves state unchanged', () => {
    s().addProgram(prog('p1'));
    expect(s().importData('{oops')).toEqual({ ok: false, error: 'That is not valid JSON.' });
    expect(s().programs).toHaveLength(1);
  });
  it('rejects JSON without Lamp Studio data and leaves state unchanged', () => {
    s().addProgram(prog('p1'));
    expect(s().importData('{}')).toEqual({
      ok: false,
      error: 'No Lamp Studio data found in that file.',
    });
    expect(s().programs).toHaveLength(1);
  });
  it('a wrong-typed list or settings leaves state unchanged', () => {
    s().addProgram(prog('p1'));
    s().setSettings({ maxFps: 7 });
    expect(s().importData('{"programs":"x"}')).toEqual({
      ok: false,
      error: 'No Lamp Studio data found in that file.',
    });
    expect(s().importData('{"settings":null}').ok).toBe(false);
    expect(s().importData('{"ideas":{"a":1}}').ok).toBe(false);
    expect(s().programs.map((p) => p.id)).toEqual(['p1']);
    expect(s().settings.maxFps).toBe(7);
  });
  it('a non-empty list with no valid items does not replace current data', () => {
    s().addProgram(prog('p1'));
    expect(s().importData(JSON.stringify({ programs: [{ id: 1 }] })).ok).toBe(false);
    expect(s().programs.map((p) => p.id)).toEqual(['p1']);
  });
  it('an empty list in a backup replaces', () => {
    s().addProgram(prog('p1'));
    expect(s().importData('{"programs":[]}').ok).toBe(true);
    expect(s().programs).toEqual([]);
  });
  it('invalid settings values keep the current ones; secrets never land in the store', async () => {
    s().setSettings({ maxFps: 7 });
    s().importData('{"settings":{"maxFps":"x","anthropicApiKey":"sk-x"}}');
    s().addProgram(prog('p1'));
    expect(s().settings.maxFps).toBe(7);
    await new Promise((r) => setTimeout(r, 0));
    expect(await AsyncStorage.getItem('lamp-studio')).not.toContain('sk-x');
    expect(s().exportData()).not.toContain('sk-x');
  });
  it('strips unknown keys from imported items', () => {
    s().importData(JSON.stringify({ programs: [{ ...prog('p1'), apiKey: 'sk-x' }] }));
    expect(s().exportData()).not.toContain('sk-x');
  });
  it('skips invalid items and keeps valid ones', () => {
    const json = JSON.stringify({
      programs: [prog('good'), { id: 5 }, 'junk'],
      favorites: [fav('f'), { nope: true }],
      ideas: [idea('i'), { id: 'bad' }],
    });
    expect(s().importData(json).ok).toBe(true);
    expect(s().programs.map((p) => p.id)).toEqual(['good']);
    expect(s().favorites.map((p) => p.id)).toEqual(['f']);
    expect(s().ideas.map((p) => p.id)).toEqual(['i']);
  });
});

const MEASURED: LampCapabilities = { ...DEFAULT_CAPABILITIES, segments: 14, maxFrameHz: 40, lanPtReal: 'confirmed', measuredAt: 1_700_000_000_000 };
const labResult = (capabilities: LampCapabilities): LampLabResult => ({
  startedAt: 1_700_000_000_000,
  finishedAt: 1_700_000_030_000,
  ip: '192.168.1.42',
  sku: 'H8076',
  firmware: { wifiVersionSoft: '1.00.20' },
  probes: [{ id: 'latency', status: 'ok', summary: 'Answers in 40 ms', detail: 'Median of 10 pings.', data: { medianMs: 40 } }],
  capabilities,
});

describe('capabilities and Lamp Lab', () => {
  it('a fresh store has INITIAL_CAPABILITIES (the H8076A measured defaults: razer on 14 ICs) and no Lamp Lab result', () => {
    expect(s().capabilities).toEqual(INITIAL_CAPABILITIES);
    expect(s().capabilities).toMatchObject({ razer: 'confirmed', icCount: 14, lanPtReal: 'unknown', measuredAt: null });
    expect(s().lampLab).toBeNull();
    expect(INITIAL_DATA).toMatchObject({ capabilities: INITIAL_CAPABILITIES, lampLab: null });
  });
  it('setCapabilities patches', () => {
    s().setCapabilities({ segments: 14, lanPtReal: 'confirmed' });
    expect(s().capabilities).toEqual({ ...INITIAL_CAPABILITIES, segments: 14, lanPtReal: 'confirmed' });
    s().setCapabilities({ maxFrameHz: 45 });
    expect(s().capabilities).toEqual({ ...INITIAL_CAPABILITIES, segments: 14, lanPtReal: 'confirmed', maxFrameHz: 45 });
  });
  it('setLampLab(result) stores it and copies result.capabilities into capabilities; setLampLab(null) clears lampLab and keeps capabilities', () => {
    const result = labResult(MEASURED);
    s().setLampLab(result);
    expect(s().lampLab).toEqual(result);
    expect(s().capabilities).toEqual(MEASURED);
    s().setLampLab(null);
    expect(s().lampLab).toBeNull();
    expect(s().capabilities).toEqual(MEASURED);
  });
  it('setLampLab with a single-probe result merges it into the stored run: that probe replaced, the others kept, capabilities and finishedAt updated', () => {
    const full: LampLabResult = {
      ...labResult(MEASURED),
      probes: [
        { id: 'latency', status: 'ok', summary: 'Answers in 40 ms', detail: '', data: { medianMs: 40 } },
        { id: 'color', status: 'ok', summary: '16.7M colours', detail: '', data: { minBrightness: 1 } },
        { id: 'segments', status: 'warn', summary: 'Fewer', detail: '', data: {} },
      ],
    };
    s().setLampLab(full);
    const again: LampLabResult = {
      startedAt: 1_700_000_100_000,
      finishedAt: 1_700_000_130_000,
      ip: '192.168.1.42',
      sku: 'H8076',
      firmware: null,
      probes: [{ id: 'segments', status: 'ok', summary: '14 addressable', detail: 'All seven lit.', data: { segments: 14 } }],
      capabilities: { ...MEASURED, segments: 14 },
    };
    s().setLampLab(again);
    const stored = s().lampLab!;
    expect(stored.probes.map((p) => p.id)).toEqual(['latency', 'color', 'segments']);
    expect(stored.probes[0]).toEqual(full.probes[0]);
    expect(stored.probes[1]).toEqual(full.probes[1]);
    expect(stored.probes[2]).toEqual(again.probes[0]);
    expect(stored.finishedAt).toBe(again.finishedAt);
    expect(stored.capabilities).toEqual({ ...MEASURED, segments: 14 });
    expect(stored.firmware).toEqual(full.firmware); // a row re-run does not scan: the stored firmware stays
    expect(s().capabilities).toEqual({ ...MEASURED, segments: 14 });

    // a probe the stored run never had is added
    s().setLampLab({ ...again, probes: [{ id: 'white', status: 'ok', summary: '2700-6500 K', detail: '', data: {} }] });
    expect(s().lampLab!.probes.map((p) => p.id)).toEqual(['latency', 'color', 'segments', 'white']);

    // a run that covers every stored probe replaces the run whole
    const replaced: LampLabResult = { ...full, startedAt: 5, finishedAt: 6, firmware: null, probes: [...full.probes, { id: 'white', status: 'skipped', summary: '', detail: '', data: {} }] };
    s().setLampLab(replaced);
    expect(s().lampLab).toEqual(replaced);
  });
  it('setLampLab with a single-probe result and no stored run stores it as it is', () => {
    const one: LampLabResult = { ...labResult(MEASURED), probes: [{ id: 'white', status: 'ok', summary: '', detail: '', data: {} }] };
    s().setLampLab(one);
    expect(s().lampLab).toEqual(one);
  });
  it('capabilities and lampLab are persisted and exported; an import restores them, sanitized', () => {
    s().setLampLab(labResult(MEASURED));
    const json = s().exportData();
    expect(JSON.parse(json).data).toMatchObject({ capabilities: MEASURED, lampLab: labResult(MEASURED) });
    useAppStore.setState(INITIAL_DATA);
    expect(s().importData(json)).toEqual({ ok: true });
    expect(s().capabilities).toEqual(MEASURED);
    expect(s().lampLab).toEqual(labResult(MEASURED));

    // junk in a backup falls back one field at a time; a backup without them leaves them alone
    const junk = json.replaceAll('"segments":14', '"segments":9').replaceAll('"maxFrameHz":40', '"maxFrameHz":"fast"');
    expect(s().importData(junk)).toEqual({ ok: true });
    expect(s().capabilities).toEqual({ ...MEASURED, segments: 7, maxFrameHz: 20 });
    expect(s().lampLab?.capabilities).toEqual({ ...MEASURED, segments: 7, maxFrameHz: 20 });
    s().setLampLab(labResult(MEASURED));
    expect(s().importData('{"settings":{"haptics":false}}')).toEqual({ ok: true });
    expect(s().capabilities).toEqual(MEASURED);
    expect(s().lampLab).toEqual(labResult(MEASURED));
  });
  it('setCapabilities sanitizes the merged result', () => {
    s().setCapabilities({ segments: 9 as unknown as 14, maxFrameHz: Infinity, lanPtReal: 'confirmed' });
    expect(s().capabilities).toEqual({ ...INITIAL_CAPABILITIES, lanPtReal: 'confirmed' });
  });
  it('rehydrate without capabilities -> INITIAL_CAPABILITIES; with segments 14 -> 14 on the stored defaults; junk -> defaults', async () => {
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { settings: { haptics: false } }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().capabilities).toEqual(INITIAL_CAPABILITIES);
    expect(s().lampLab).toBeNull();
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { capabilities: { segments: 14 }, lampLab: labResult(MEASURED) }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().capabilities).toEqual({ ...DEFAULT_CAPABILITIES, segments: 14 });
    expect(s().lampLab).toEqual(labResult(MEASURED));
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { capabilities: { segments: 9, maxFrameHz: 'fast' }, lampLab: 'x' }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().capabilities).toEqual(INITIAL_CAPABILITIES);
    expect(s().lampLab).toBeNull();
  });
  it('rehydrate lifts never-measured capabilities saved by an older build (razer unknown, no Lamp Lab run) to the 14-zone defaults', async () => {
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { capabilities: DEFAULT_CAPABILITIES, lampLab: null }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().capabilities).toEqual(INITIAL_CAPABILITIES);
    // The same stored data with the green check answered keeps that answer.
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { capabilities: { ...DEFAULT_CAPABILITIES, lanPtReal: 'confirmed' }, lampLab: null }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().capabilities).toEqual({ ...INITIAL_CAPABILITIES, lanPtReal: 'confirmed' });
    // A measured run is never touched, even when it found 7 ICs.
    const seven = { ...MEASURED, razer: 'confirmed' as const, icCount: 7 };
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { capabilities: seven, lampLab: labResult(seven) }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().capabilities).toEqual(seven);
  });
  it('a rehydrated lampLab gets its capabilities sanitized too', async () => {
    const raw = { ...labResult(MEASURED), capabilities: { segments: 14, lanPtReal: 'maybe' } };
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { lampLab: raw }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().lampLab?.capabilities).toEqual({ ...DEFAULT_CAPABILITIES, segments: 14 });
  });
});

describe('persistence', () => {
  it('persists to AsyncStorage under "lamp-studio"', async () => {
    s().addProgram(prog('persisted'));
    await new Promise((r) => setTimeout(r, 0));
    const raw = await AsyncStorage.getItem('lamp-studio');
    expect(raw).toContain('persisted');
    expect(raw).not.toContain('addProgram');
  });
  it('rehydrate fills new settings fields with defaults', async () => {
    const { maxFps: _omit, ...rest } = INITIAL_DATA.settings;
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { settings: { ...rest, haptics: false } }, version: 1 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().settings.maxFps).toBe(30);
    expect(s().settings.haptics).toBe(false);
  });
  it('rehydrate gives an older connection the hub fields: useHub on, no hub address', async () => {
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { connection: { ip: '192.168.1.66', device: null, sku: 'H8076', lastSeenAt: 5 } }, version: 1 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().connection).toEqual({ ip: '192.168.1.66', device: null, sku: 'H8076', lastSeenAt: 5, useHub: true, hubAddress: null, directArmed: false });
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { connection: { useHub: 'yes', hubAddress: 7 } }, version: 1 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().connection).toMatchObject({ useHub: true, hubAddress: null });
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { connection: { useHub: false, hubAddress: '192.168.1.40' } }, version: 1 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().connection).toMatchObject({ useHub: false, hubAddress: '192.168.1.40' });
    // the phone's own-arm marker survives a restart (per device, never synced)
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { connection: { directArmed: true } }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().connection.directArmed).toBe(true);
    await AsyncStorage.setItem('lamp-studio', JSON.stringify({ state: { connection: { directArmed: 'yes' } }, version: 1 }));
    await useAppStore.persist.rehydrate();
    expect(s().connection.directArmed).toBe(false);
  });
  it('rehydrate tolerates wrong types', async () => {
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({
        state: { programs: 'x', chat: 5, settings: 'bad', recentColors: [1, '#abc'] },
        version: 1,
      }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().programs).toEqual([]);
    expect(s().settings).toEqual(INITIAL_DATA.settings);
    expect(s().recentColors).toEqual([]);
  });
  it('rehydrate loads data from another persist version without console.error', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { programs: [prog('v2')] }, version: 2 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().programs.map((p) => p.id)).toEqual(['v2']);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('rehydrate replaces invalid setting values with defaults', async () => {
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({
        state: {
          settings: {
            maxFps: 'x',
            aiEffort: 5,
            aiModel: '',
            transportPreference: 'ble',
            haptics: 'yes',
            githubRepo: null,
            anthropicApiKey: 'sk-x',
          },
        },
        version: 1,
      }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().settings).toEqual({
      ...INITIAL_DATA.settings,
      transportPreference: 'ble',
      githubRepo: null,
    });
  });
  it('rehydrate clamps maxFps to MAX_FPS and null maxFps falls back to the default', async () => {
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { settings: { maxFps: 500 } }, version: 1 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().settings.maxFps).toBe(MAX_FPS);
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { settings: { maxFps: null } }, version: 1 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().settings.maxFps).toBe(INITIAL_DATA.settings.maxFps);
  });
  it('rehydrate cleans idea optional fields and drops unknown keys', async () => {
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({ state: { ideas: [{ ...idea('i'), githubIssueUrl: 5, extra: 1 }] }, version: 1 }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().ideas[0]).toEqual(idea('i'));
  });
  it('data saved with the removed AI loads: chat and the AI settings are dropped and not saved again', async () => {
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({
        state: {
          programs: [prog('kept')],
          chat: [{ id: 'm1', role: 'user', text: 'hi', createdAt: 1, actions: [{ type: 'setColor', label: 'L', ok: true }] }],
          settings: { aiModel: 'claude-opus-5-5', aiEffort: 'high', haptics: false },
          ideas: [{ ...idea('from-ai'), source: 'ai' }],
        },
        version: 1,
      }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().programs.map((p) => p.id)).toEqual(['kept']);
    expect(s().settings).toEqual({ ...INITIAL_DATA.settings, haptics: false });
    expect(s().ideas[0]?.source).toBe('ai');
    expect('chat' in s()).toBe(false);
    s().addRecentColor('#123456'); // any write saves the store again
    const saved = JSON.parse((await AsyncStorage.getItem('lamp-studio')) ?? '{}');
    expect(saved.state.chat).toBeUndefined();
    expect(saved.state.settings.aiModel).toBeUndefined();
    expect(saved.state.settings.aiEffort).toBeUndefined();
  });
  it('rehydrate keeps only unique lowercase #rrggbb recent colors', async () => {
    await AsyncStorage.setItem(
      'lamp-studio',
      JSON.stringify({
        state: { recentColors: ['red', '#ABC', '#FF0000', '#ff0000', '#00ff00'] },
        version: 1,
      }),
    );
    await useAppStore.persist.rehydrate();
    expect(s().recentColors).toEqual(['#ff0000', '#00ff00']);
  });
  it('isStoreHydrated is true after rehydrate and onStoreHydrated fires exactly once', async () => {
    const p = useAppStore.persist.rehydrate();
    expect(isStoreHydrated()).toBe(false);
    const fn = jest.fn();
    const off = onStoreHydrated(fn);
    expect(fn).not.toHaveBeenCalled();
    await p;
    expect(isStoreHydrated()).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    const again = jest.fn();
    const off2 = onStoreHydrated(again);
    expect(again).toHaveBeenCalledTimes(1);
    off2();
  });
  it.each([
    ['unparsable stored JSON', async () => AsyncStorage.setItem('lamp-studio', '{oops')],
    [
      'a rejecting getItem',
      async () => {
        jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));
      },
    ],
  ])('hydration failure (%s) still marks the store ready with defaults', async (_n, arrange) => {
    await arrange();
    useAppStore.setState(INITIAL_DATA);
    const p = useAppStore.persist.rehydrate();
    expect(isStoreHydrated()).toBe(false);
    const fn = jest.fn();
    const off = onStoreHydrated(fn);
    await p;
    expect(fn).toHaveBeenCalledTimes(1);
    expect(isStoreHydrated()).toBe(true);
    expect(s().programs).toEqual(INITIAL_DATA.programs);
    expect(s().settings).toEqual(INITIAL_DATA.settings);
    off();
    jest.restoreAllMocks();
  });
});
