import { IDLE_PLAYER_STATE, player } from '../engine/player';
import type { LightProgram } from '../engine/program';
import type { LampTransport, TransportCapabilities } from '../govee/types';
import { INITIAL_LAMP_STATE, INITIAL_STATUS, lamp } from '../lamp/service';
import type { Panel } from '../panels/panel';
import { INITIAL_DATA, useAppStore } from '../store/store';
import { buildSnapshot } from './snapshot';

// BUILTIN_PROGRAMS is filled by another task; pin one built-in here.
jest.mock('../engine/builtins', () => ({
  ...jest.requireActual('../engine/builtins'),
  BUILTIN_PROGRAMS: [
    {
      id: 'builtin-rainbow',
      name: 'Rainbow Flow',
      emoji: '🌈',
      kind: 'animated',
      layers: [{ effect: 'rainbow', colors: [] }],
      createdBy: 'builtin',
    },
  ],
}));

const CAPABILITIES: TransportCapabilities = {
  power: true,
  brightness: true,
  color: true,
  white: true,
  segmentColors: true,
  segmentBrightness: true,
  scenes: true,
  music: true,
  gradient: true,
  frameStreaming: false,
  rawPackets: false,
  readState: true,
  maxFps: 30,
  maxFrameHz: 60,
};

const program = (id: string, createdAt: number, extra: Partial<LightProgram> = {}): LightProgram => ({
  id,
  name: `Program ${id}`,
  kind: 'static',
  layers: [{ effect: 'solid', colors: ['red'] }],
  createdBy: 'ai',
  createdAt,
  ...extra,
});

const panel = (id: string, createdAt: number): Panel => ({ id, name: `Panel ${id}`, sections: [], createdAt });

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  useAppStore.setState(INITIAL_DATA);
});

test('buildSnapshot reflects lamp state, status, player state and store items; marks builtins builtin:true', () => {
  const lampState = { ...INITIAL_LAMP_STATE, on: false, brightness: 35, kelvin: 2700, updatedAt: 5 };
  const status = { ...INITIAL_STATUS, kind: 'demo' as const, connected: true, detail: 'Demo lamp' };
  jest.spyOn(lamp, 'getState').mockReturnValue(lampState);
  jest.spyOn(lamp, 'getStatus').mockReturnValue(status);
  jest.spyOn(lamp, 'getTransport').mockReturnValue({ capabilities: CAPABILITIES } as LampTransport);
  jest.spyOn(player, 'getState').mockReturnValue({
    ...IDLE_PLAYER_STATE,
    programId: 'prog-new',
    playing: true,
    params: { speed: 70 },
  });
  const speed = { key: 'speed', label: 'Speed', type: 'number' as const, default: 50, min: 0, max: 100 };
  useAppStore.setState({
    programs: [
      program('prog-old', 1),
      program('prog-new', 2, { emoji: '🌅', description: 'Warm fade.', kind: 'animated', params: [speed] }),
    ],
    panels: [panel('panel-a', 1), panel('panel-b', 2)],
    favorites: [{ id: 'fav-1', name: 'Reading', emoji: '📖', action: { kind: 'white', kelvin: 4000 }, createdAt: 3 }],
    ideas: [
      { id: 'idea-1', title: 'Sunrise alarm', details: 'Wake me up.', createdAt: 4, status: 'new', source: 'ai' },
    ],
  });

  const snap = buildSnapshot();

  expect(snap.lamp).toEqual(lampState);
  expect(snap.status).toEqual(status);
  expect(snap.capabilities).toEqual(CAPABILITIES);
  expect(snap.profile).toBe(lamp.profile);
  expect(snap.player).toEqual({ programId: 'prog-new', playing: true, params: { speed: 70 } });
  // The user's programs, newest first, then the built-ins.
  expect(snap.programs).toEqual([
    {
      id: 'prog-new',
      name: 'Program prog-new',
      emoji: '🌅',
      kind: 'animated',
      description: 'Warm fade.',
      params: [speed],
      builtin: false,
    },
    { id: 'prog-old', name: 'Program prog-old', kind: 'static', builtin: false },
    { id: 'builtin-rainbow', name: 'Rainbow Flow', emoji: '🌈', kind: 'animated', builtin: true },
  ]);
  expect(snap.panels).toEqual([
    { id: 'panel-b', name: 'Panel panel-b' },
    { id: 'panel-a', name: 'Panel panel-a' },
  ]);
  expect(snap.favorites).toEqual([{ id: 'fav-1', name: 'Reading', emoji: '📖' }]);
  expect(snap.ideas).toEqual([{ id: 'idea-1', title: 'Sunrise alarm', status: 'new' }]);
});

test('without a transport there are no capabilities, and the stubs give the idle player', () => {
  const snap = buildSnapshot();
  expect(snap.capabilities).toBeNull();
  expect(snap.player).toEqual({ programId: null, playing: false, params: {} });
  expect(snap.programs.map((p) => p.id)).toEqual(['builtin-rainbow']);
});

test('localTime reads like "Tue 1 Dec, 21:40"', () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 1, 21, 40) });
  expect(buildSnapshot().localTime).toBe('Tue 1 Dec, 21:40');
  jest.setSystemTime(new Date(2027, 0, 1, 9, 5));
  expect(buildSnapshot().localTime).toBe('Fri 1 Jan, 09:05');
});
