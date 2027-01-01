/**
 * Integration across the real lamp service (demo transport), the real player and the real store:
 * the cross-task contracts the plan pins (Task 15).
 */
import { BUILTIN_PROGRAMS, findBuiltin } from '@/lib/engine/builtins';
import { player } from '@/lib/engine/player';
import { createDemoTransport, type DemoTransport } from '@/lib/govee/demo';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

const RAINBOW = BUILTIN_PROGRAMS[1];
const NIGHT_LIGHT = findBuiltin('builtin-night-light')!;
const NIGHT_LIGHT_CODE = NIGHT_LIGHT.native?.kind === 'scene' ? NIGHT_LIGHT.native.code : -1;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits (real time) until `check` holds, at most 2 s. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await sleep(10);
  expect(check()).toBe(true);
}

let demo: DemoTransport;

beforeEach(async () => {
  demo = createDemoTransport({ latencyMs: 0 });
  await lamp.setTransport(demo, 'Demo lamp');
  useAppStore.setState({ programs: [], panels: [], favorites: [], ideas: [] });
  player.stop();
});

afterEach(async () => {
  player.stop();
  lamp.cancelSequence();
  await lamp.setTransport(null);
});

describe('lamp service + player', () => {
  it('lamp.run(runProgram) starts the program on the real player', async () => {
    expect(RAINBOW.kind).toBe('animated');
    await lamp.run({ kind: 'runProgram', programId: RAINBOW.id });
    expect(player.getState().programId).toBe(RAINBOW.id);
    expect(player.getState().playing).toBe(true);
  });

  it('a manual control (setColor) stops the running program', async () => {
    await lamp.run({ kind: 'runProgram', programId: RAINBOW.id });
    expect(player.getState().programId).toBe(RAINBOW.id);
    await lamp.setColor({ r: 255, g: 0, b: 0 });
    expect(player.getState().programId).toBeNull();
    expect(lamp.getState().color).toEqual({ r: 255, g: 0, b: 0 });
  });

  it('a native program keeps player.getState().programId on it (static look, not ticking)', async () => {
    expect(NIGHT_LIGHT.kind).toBe('native');
    await player.play(NIGHT_LIGHT);
    expect(player.getState()).toMatchObject({ programId: NIGHT_LIGHT.id, playing: false });
    await until(() => lamp.getState().scene?.code === NIGHT_LIGHT_CODE);
    expect(player.getState().programId).toBe(NIGHT_LIGHT.id);
  });

  it('a manual control cancels a running sequence (the later steps never run)', async () => {
    const run = lamp.run({
      kind: 'sequence',
      steps: [
        { kind: 'color', color: '#0000ff' },
        { kind: 'wait', ms: 5000 },
        { kind: 'color', color: '#00ff00' },
      ],
    });
    await until(() => lamp.getState().color?.b === 255);
    await lamp.setColor({ r: 255, g: 0, b: 0 });
    await run; // the pending wait ends at once
    await sleep(50);
    expect(lamp.getState().color).toEqual({ r: 255, g: 0, b: 0 });
    expect(demo.log.some((e) => e.cmd === 'color' && JSON.stringify(e.args).includes('"g":255'))).toBe(false);
  });

  it('lamp.sendFrame updates LampState and applies frame.brightness', async () => {
    const colors = Array.from({ length: lamp.profile.segments }, (_, i) => ({ r: i * 10, g: 0, b: 0 }));
    await lamp.sendFrame({ colors, brightness: 37 });
    const state = lamp.getState();
    expect(state.brightness).toBe(37);
    expect(state.segments?.[lamp.profile.segments - 1]).toEqual({ r: (lamp.profile.segments - 1) * 10, g: 0, b: 0 });
  });
});
