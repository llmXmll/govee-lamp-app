/**
 * Integration across the real lamp service (demo transport), the real player, the real store, the
 * AI executor and the chat controller: the cross-task contracts the plan pins (Task 15).
 */
import { createChat } from '@/lib/ai/chat';
import { executeAssistantTurn } from '@/lib/ai/executorApp';
import type { AssistantTurn } from '@/lib/ai/schema';
import type { AppSnapshot } from '@/lib/ai/snapshot';
import { BUILTIN_PROGRAMS, findBuiltin } from '@/lib/engine/builtins';
import { player } from '@/lib/engine/player';
import type { ProgramSpec } from '@/lib/engine/program';
import { createDemoTransport, type DemoTransport } from '@/lib/govee/demo';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

const RAINBOW = BUILTIN_PROGRAMS[1];
const NIGHT_LIGHT = findBuiltin('builtin-night-light')!;
const NIGHT_LIGHT_CODE = NIGHT_LIGHT.native?.kind === 'scene' ? NIGHT_LIGHT.native.code : -1;
const SNAPSHOT = { localTime: 'Tue 1 Dec, 21:40' } as AppSnapshot;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits (real time) until `check` holds, at most 2 s. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await sleep(10);
  expect(check()).toBe(true);
}

const SPEC: ProgramSpec = {
  name: 'Ember Breath',
  description: 'Deep coals that swell and settle.',
  kind: 'animated',
  layers: [{ effect: 'breathe', colors: ['#ff3000', '#200000'], speed: 20 }],
};

let demo: DemoTransport;

beforeEach(async () => {
  demo = createDemoTransport({ latencyMs: 0 });
  await lamp.setTransport(demo, 'Demo lamp');
  useAppStore.setState({ programs: [], panels: [], favorites: [], ideas: [], chat: [] });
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

describe('AI executor on real deps', () => {
  it('saveProgram with runNow stores the program and plays it', async () => {
    const turn: AssistantTurn = { reply: 'Here it is.', actions: [{ type: 'saveProgram', program: SPEC, runNow: true }], suggestions: [] };
    const results = await executeAssistantTurn(turn);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ type: 'saveProgram', ok: true });
    const id = results[0].refId!;
    expect(useAppStore.getState().programs.map((p) => p.id)).toEqual([id]);
    expect(player.getState().programId).toBe(id);
  });

  it('saveProgram replacing an existing id updates it in place in the real store', async () => {
    const first = await executeAssistantTurn({ reply: '', actions: [{ type: 'saveProgram', program: SPEC, runNow: false }], suggestions: [] });
    const id = first[0].refId!;
    const edited: ProgramSpec = { ...SPEC, name: 'Ember Breath II' };
    const second = await executeAssistantTurn({
      reply: '',
      actions: [{ type: 'saveProgram', program: edited, runNow: false, replacesProgramId: id }],
      suggestions: [],
    });
    expect(second[0].refId).toBe(id);
    const programs = useAppStore.getState().programs;
    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({ id, name: 'Ember Breath II', createdBy: 'ai' });
  });
});

describe('chat end to end (fake ask, real store, real executor)', () => {
  it('appends the user turn, then the assistant turn with its results', async () => {
    const turn: AssistantTurn = {
      reply: 'Warm white, coming up.',
      actions: [{ type: 'applyNow', label: 'Warm white', action: { kind: 'white', kelvin: 2700 } }],
      suggestions: ['Dimmer'],
    };
    const chat = createChat({
      getStore: () => useAppStore.getState(),
      getApiKey: async () => 'sk-ant-test',
      ask: async () => turn,
      execute: (t) => executeAssistantTurn(t),
      snapshot: () => SNAPSHOT,
      newId: (p) => `${p}-${Math.random().toString(36).slice(2)}`,
      now: () => Date.now(),
    });
    await chat.send('make it warm');
    const messages = useAppStore.getState().chat;
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[0].text).toBe('make it warm');
    expect(messages[1].text).toBe('Warm white, coming up.');
    expect(messages[1].actions?.[0]).toMatchObject({ type: 'applyNow', ok: true });
    expect(lamp.getState().kelvin).toBe(2700);
    expect(chat.getStatus()).toEqual({ busy: false, error: null });
  });
});
