import { EFFECT_TYPES, ProgramSpecSchema } from '../engine/program';
import { H8076_PROFILE } from '../govee/profile';
import { SCENE_CATALOG } from '../govee/scenes';
import { INITIAL_LAMP_STATE, INITIAL_STATUS } from '../lamp/service';
import { PanelSpecSchema } from '../panels/panel';
import { EXAMPLE_PANEL, EXAMPLE_PROGRAM, buildStateNote, buildSystemPrompt } from './prompt';
import { AssistantActionSchema } from './schema';
import type { AppSnapshot } from './snapshot';

const ACTION_TYPES = AssistantActionSchema.options.map((o) => o.shape.type.value);

function snapshot(patch: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    lamp: { ...INITIAL_LAMP_STATE, on: true, brightness: 42, color: { r: 255, g: 0, b: 0 }, kelvin: null },
    status: { ...INITIAL_STATUS, kind: 'lan', connected: true, detail: '192.168.1.42 over Wi-Fi' },
    capabilities: null,
    profile: H8076_PROFILE,
    player: { programId: null, playing: false, params: {} },
    programs: [
      { id: 'prog-sunset', name: 'Sunset Drift', emoji: '🌅', kind: 'animated', builtin: false },
      { id: 'builtin-rainbow', name: 'Rainbow Flow', kind: 'animated', builtin: true },
    ],
    panels: [{ id: 'panel-movie', name: 'Movie Night', emoji: '🎬' }],
    favorites: [{ id: 'fav-reading', name: 'Reading light' }],
    ideas: [{ id: 'idea-alarm', title: 'Sunrise alarm', status: 'new' }],
    localTime: 'Tue 1 Dec, 21:40',
    ...patch,
  };
}

/** A fresh copy of prompt.ts, so its memoized system prompt is built again. */
function freshPromptModule(): typeof import('./prompt') {
  let module: typeof import('./prompt') | undefined;
  jest.isolateModules(() => {
    module = jest.requireActual<typeof import('./prompt')>('./prompt');
  });
  if (!module) throw new Error('prompt module did not load');
  return module;
}

const hasId = (text: string, id: string) => new RegExp(`\\b${id}\\b`).test(text);

describe('buildSystemPrompt', () => {
  afterEach(() => jest.useRealTimers());

  test('system prompt is identical across calls and has no date/time', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 1, 21, 40) });
    const firstModule = freshPromptModule();
    const first = firstModule.buildSystemPrompt();
    jest.setSystemTime(new Date(2027, 5, 15, 8, 5));
    const laterModule = freshPromptModule();
    const later = laterModule.buildSystemPrompt();

    expect(laterModule).not.toBe(firstModule); // really built twice
    expect(later).toBe(first);
    expect(buildSystemPrompt()).toBe(buildSystemPrompt());
    expect(first).not.toMatch(/\b\d{1,2}:\d{2}\b/);
    expect(first).not.toContain('2026');
    expect(first).not.toContain('2027');
  });

  test('mentions the profile segment count (7) with index 0 at the bottom, its kelvin range (2200 and 6500 K), every music mode name', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain(`${H8076_PROFILE.segments} segments`);
    expect(prompt).toContain('7 segments');
    expect(prompt).toMatch(/segment 0 is (at )?the bottom/i);
    expect(prompt).toContain(`${H8076_PROFILE.kelvin.min} K`);
    expect(prompt).toContain(`${H8076_PROFILE.kelvin.max} K`);
    expect(prompt).not.toContain('2000 K');
    expect(prompt).not.toContain('9000 K');
    for (const mode of H8076_PROFILE.musicModes) {
      expect(prompt).toContain(`${mode.id} ${mode.name}`);
    }
  });

  test('lists every EFFECT_TYPES name, every SCENE_CATALOG name with its code, every AssistantAction type', () => {
    const prompt = buildSystemPrompt();
    for (const effect of EFFECT_TYPES) {
      expect(prompt).toMatch(new RegExp(`^- ${effect}: \\S`, 'm'));
    }
    // Effect descriptions come from EffectTypeSchema.
    expect(prompt).toContain('- strobe: flashes colors[0] on/off (speed = rate). Use sparingly.');
    for (const scene of SCENE_CATALOG) {
      expect(prompt).toContain(`${scene.name} (${scene.code})`);
    }
    expect(ACTION_TYPES).toHaveLength(6);
    for (const type of ACTION_TYPES) {
      expect(prompt).toContain(type);
    }
  });

  test('is under 40000 characters', () => {
    const prompt = buildSystemPrompt();
    expect(prompt.length).toBeLessThan(40000);
    // Long enough to be worth caching (Opus 5.5 caches prefixes of 512+ tokens).
    expect(prompt.length).toBeGreaterThan(4000);
  });

  test('teaches the reply style, the <app_state> block and gentle strobes', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toMatch(/1-3 short sentences/);
    expect(prompt).toMatch(/no markdown tables/i);
    expect(prompt).toMatch(/up to 3 suggestions/i);
    expect(prompt).toContain('<app_state>');
    expect(prompt).toContain('never above speed 30');
  });

  test('the system prompt says the owner loves red and stays byte-identical across calls', () => {
    const first = freshPromptModule().buildSystemPrompt();
    const second = freshPromptModule().buildSystemPrompt();
    expect(first).toContain("The owner's favourite colour is red");
    expect(first).toMatch(/when a request names no colou?r, lean toward reds/);
    expect(first).toContain('the Red collection programs are good starting points');
    expect(second).toBe(first);
    expect(buildSystemPrompt()).toBe(buildSystemPrompt());
  });

  test('says the assistant cannot delete ideas: deleteItem covers only programs, panels and favorites', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toMatch(/deleteItem: only .*program, panel or favorite/);
    expect(prompt).toMatch(/can't delete ideas/);
  });

  test("teaches the renderer's conventions: sparkle background, fire colors, bottom-to-top segments, slowed cycles, strobe", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toMatch(/in sparkle, colors\[0\] is the background and colors\[1\.\.\] the twinkles/);
    expect(prompt).toMatch(/fire colors can be in any order/);
    expect(prompt).toMatch(/A fire layer also takes height \(how far up the lamp the flames reach/);
    expect(prompt).toMatch(/ember \(the steady ember glow at the base/);
    expect(prompt).toMatch(/segments .* read bottom to top for every effect except segments/);
    expect(prompt).toMatch(/never flashes more than 2-3 times a second/);
    expect(prompt).toMatch(/fast cycles are slowed automatically/);
    expect(prompt).toMatch(/never promise a fast strobe/);
    expect(prompt).toMatch(/strobe at most speed 30/);
  });

  test('the prompt examples parse with the schemas, so they cannot drift', () => {
    expect(ProgramSpecSchema.safeParse(EXAMPLE_PROGRAM).success).toBe(true);
    expect(PanelSpecSchema.safeParse(EXAMPLE_PANEL).success).toBe(true);
    expect(buildSystemPrompt()).toContain(JSON.stringify(EXAMPLE_PROGRAM));
    expect(buildSystemPrompt()).toContain(JSON.stringify(EXAMPLE_PANEL));
  });
});

describe('buildStateNote', () => {
  test('state note includes on/off, brightness, color hex or kelvin, connection kind, local time, and every program/panel/favorite id', () => {
    const snap = snapshot();
    const note = buildStateNote(snap);

    expect(note.startsWith('<app_state>')).toBe(true);
    expect(note.endsWith('</app_state>')).toBe(true);
    expect(note).toContain('Lamp: on');
    expect(note).toContain('brightness 42%');
    expect(note).toContain('color #ff0000');
    expect(note).toContain('Connection: lan');
    expect(note).toContain('Local time: Tue 1 Dec, 21:40');
    for (const id of ['prog-sunset', 'builtin-rainbow', 'panel-movie', 'fav-reading', 'idea-alarm']) {
      expect(hasId(note, id)).toBe(true);
    }

    const warmOff = buildStateNote(snapshot({ lamp: { ...snap.lamp, on: false, kelvin: 2700 } }));
    expect(warmOff).toContain('Lamp: off');
    expect(warmOff).toContain('white 2700 K');

    const offline = buildStateNote(
      snapshot({ status: { ...INITIAL_STATUS, kind: null, error: 'Lamp not found on Wi-Fi' } }),
    );
    expect(offline).toContain('Connection: none, not connected');
    expect(offline).toContain('Lamp not found on Wi-Fi');
  });

  test('state note shows what is playing, segment colors, scene and transport limits', () => {
    const red = { r: 255, g: 0, b: 0 };
    const blue = { r: 0, g: 0, b: 255 };
    const note = buildStateNote(
      snapshot({
        lamp: {
          ...INITIAL_LAMP_STATE,
          segments: [...Array(5).fill(red), ...Array(H8076_PROFILE.segments - 5).fill(blue)],
          scene: { code: 22, name: 'Rainbow' },
        },
        capabilities: {
          power: true,
          brightness: true,
          color: true,
          white: true,
          segmentColors: true,
          segmentBrightness: false,
          scenes: true,
          music: false,
          gradient: true,
          frameStreaming: false,
          rawPackets: false,
          readState: true,
          maxFps: 4,
          maxFrameHz: 20,
        },
        player: { programId: 'prog-sunset', playing: true, params: { speed: 70 } },
      }),
    );

    expect(note).toContain(`segments 0-4 #ff0000, 5-${H8076_PROFILE.segments - 1} #0000ff`);
    expect(note).toContain('scene Rainbow (22)');
    expect(note).toMatch(/up to 4 fps/);
    expect(note).toMatch(/not supported: segmentBrightness, music/);
    expect(note).toMatch(/Playing: prog-sunset "Sunset Drift".*speed=70/);
  });

  test('state note caps lists at 60 programs and says how many were left out', () => {
    const programs = Array.from({ length: 75 }, (_, i) => ({
      id: `p${i}`,
      name: `Program ${i}`,
      kind: 'static' as const,
      builtin: false,
    }));
    const note = buildStateNote(snapshot({ programs }));

    for (let i = 0; i < 60; i++) expect(hasId(note, `p${i}`)).toBe(true);
    for (let i = 60; i < 75; i++) expect(hasId(note, `p${i}`)).toBe(false);
    expect(note).toMatch(/15 more not listed/);
  });
});
