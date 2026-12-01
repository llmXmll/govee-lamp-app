import AsyncStorage from '@react-native-async-storage/async-storage';

import type { LightProgram } from '../engine/program';
import type { Favorite } from '../lamp/actions';
import type { Panel } from '../panels/panel';
import {
  INITIAL_DATA,
  MAX_CHAT_MESSAGES,
  MAX_RECENT_COLORS,
  isStoreHydrated,
  onStoreHydrated,
  useAppStore,
} from './store';
import type { ChatMessage, Idea } from './types';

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
const msg = (n: number): ChatMessage => ({ id: `m${n}`, role: 'user', text: `#${n}`, createdAt: n });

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

describe('chat, colors, settings', () => {
  it('appendChat keeps the last 200', () => {
    for (let i = 1; i <= 205; i++) s().appendChat(msg(i));
    expect(s().chat).toHaveLength(MAX_CHAT_MESSAGES);
    expect(s().chat[0].text).toBe('#6');
  });
  it('updateChat patches and clearChat empties', () => {
    s().appendChat(msg(1));
    s().updateChat('m1', { text: 'edited' });
    expect(s().chat[0].text).toBe('edited');
    s().clearChat();
    expect(s().chat).toEqual([]);
  });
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
    expect(s().settings.maxFps).toBe(10);
    expect(s().settings.haptics).toBe(false);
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
    expect(s().chat).toEqual([]);
    expect(s().settings).toEqual(INITIAL_DATA.settings);
    expect(s().recentColors).toEqual(['#abc']);
  });
  it('isStoreHydrated true after rehydrate; onStoreHydrated fires', async () => {
    await useAppStore.persist.rehydrate();
    expect(isStoreHydrated()).toBe(true);
    const fn = jest.fn();
    const off = onStoreHydrated(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    const later = jest.fn();
    const off2 = onStoreHydrated(later);
    await useAppStore.persist.rehydrate();
    expect(later.mock.calls.length).toBeGreaterThanOrEqual(1);
    off2();
  });
});
