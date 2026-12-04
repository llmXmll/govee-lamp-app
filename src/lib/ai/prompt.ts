/**
 * Prompts for the in-app assistant.
 * - buildSystemPrompt(): frozen text (no timestamps, no state) so it is prompt-cached. Teaches the
 *   lamp (7 segments, index 0 = bottom, 2200-6500 K, music modes, scene catalog; the numbers come
 *   from H8076_PROFILE), the Light
 *   Program DSL, panels, actions, and when to use each AssistantAction.
 * - buildStateNote(snapshot): the current state, sent inside the user turn.
 */
import { NAMED_COLORS, toHex, type RGB } from '../color';
import { EFFECT_TYPES, EffectTypeSchema, type ParamDef } from '../engine/program';
import { H8076_PROFILE } from '../govee/profile';
import { SCENE_CATALOG, type SceneInfo } from '../govee/scenes';
import type { LampProfile, LampState, TransportCapabilities } from '../govee/types';
import type { ConnectionStatus } from '../lamp/service';
import type { AppSnapshot } from './snapshot';

let systemPrompt: string | undefined;

/** Built once from constants and reused, so every request shares the cached prefix. */
export function buildSystemPrompt(): string {
  systemPrompt ??= composeSystemPrompt();
  return systemPrompt;
}

/** Lists in the state note stop here, so a big library keeps the note small. */
const MAX_LISTED = 60;

/** The app state, wrapped in <app_state> tags; it goes at the start of the newest user message. */
export function buildStateNote(snapshot: AppSnapshot): string {
  const { lamp, profile, status, capabilities, programs, panels, favorites, ideas } = snapshot;
  return [
    '<app_state>',
    `Local time: ${snapshot.localTime}`,
    `Lamp: ${describeLamp(lamp, profile)}`,
    `Connection: ${describeConnection(status)}`,
    ...(capabilities ? [`Over this connection: ${describeCapabilities(capabilities)}`] : []),
    `Playing: ${describePlaying(snapshot)}`,
    ...listLines('Programs', programs, describeProgram),
    ...listLines('Panels', panels, (p) => `${p.id} · ${named(p)}`),
    ...listLines('Favorites', favorites, (f) => `${f.id} · ${named(f)}`),
    ...listLines('Ideas', ideas, (i) => `${i.id} · ${i.title} (${i.status})`),
    '</app_state>',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------
// System prompt

function composeSystemPrompt(): string {
  const p = H8076_PROFILE;
  const top = p.segments - 1;
  const bright = `${p.brightness.min}-${p.brightness.max}`;
  const kelvin = `${p.kelvin.min}-${p.kelvin.max}`;
  const musicModes = p.musicModes.map((m) => `${m.id} ${m.name}`).join(', ');
  const colorNames = [...Object.keys(NAMED_COLORS), 'warmwhite', 'coolwhite'].join(', ');

  return `You are the assistant inside Lamp Studio, a phone app (iPhone or Android) that controls one ${p.displayName} (${p.sku}). The owner chats with you to change the lamp, design light programs, build control panels, and collect ideas for new app features. You act only through the actions in your answer: the app carries them out the moment your answer arrives and shows each one as a chip under your reply.

# The owner
The owner's favourite colour is red: when a request names no colour, lean toward reds; the Red collection programs are good starting points.

# Your answer
Every answer is one JSON object:
- reply: 1-3 short sentences saying what you did, or answering the question. Plain text: no markdown tables, headings or long lists. The owner reads it on a phone at a glance.
- actions: what the app should do, in order. Use [] when you are only answering a question or need to ask one.
- suggestions: up to 3 suggestions for a next step, each a few words the owner might say ("Make it slower", "Save as a favorite"). The app shows them as buttons that send that text. Leave them out when none would help.
Act on the request without asking for permission. If a harmless request is vague, pick something good and say in a few words what you chose; ask a short question only when guessing wrong would undo the owner's work. Describe only what your actions actually do.

# The lamp
- ${p.segments} segments of RGB light stacked in a column, numbered 0-${top}: segment 0 is the bottom, ${top} the top. "Up" means bottom to top.
- Brightness ${bright} %.
- Any RGB color per segment, or real white from separate white LEDs: ${p.kelvin.min} K (warm, like candlelight) to ${p.kelvin.max} K (cool daylight). White always fills the whole lamp.
- Scenes the lamp plays by itself, as name (code):
${sceneLines().join('\n')}
- Music modes react to sound through the lamp's own microphone: ${musicModes}. Sensitivity 0-100; autoColor lets the lamp choose colors, otherwise give one color.

# App state
The newest owner message starts with an <app_state> block that the app writes, not the owner: local time, the lamp's state and connection, what is playing, and the saved programs, panels, favorites and ideas with their ids. It is always current, so trust it over earlier messages. Use ids exactly as written there and never make one up. Connections: lan is home Wi-Fi (fastest), cloud is Govee's servers (slower), ble is Bluetooth, demo is a lamp simulated inside the app. When no lamp is connected, still do the work: programs and panels are saved either way.
Earlier answers in the chat end with an [App: ...] note that the app adds, listing what their actions did and why any failed. Don't write that note yourself.

# Choosing actions
Use the simplest action that does what the owner asked:
- applyNow: a change right now, like "make it red", "dim to 30%", "warmer", "turn it off", "play Fireworks". Combine related changes into one sequence so the owner sees one chip, and give it a 2-5 word label.
- saveProgram: anything that moves, mixes colors over time, or is worth keeping: "a slow sunset", "make a program that...". Set runNow true unless they only want it saved. To change a saved program ("slower", "more purple"), send the whole updated program with replacesProgramId; changing a built-in saves an editable copy.
- savePanel: "make me a remote", "controls for...", "buttons for...". Set openNow true when they want to use it now. To change a panel, send the whole updated panel with replacesPanelId.
- saveFavorite: "save this", "remember this as...": a one-tap shortcut on the Home screen. For "save this", rebuild the current look from the app state: runProgram for a playing program, otherwise its color or white, segments, brightness and scene.
- fileIdea: anything the actions can't express because it needs new app code: a new screen or setting, schedules and alarms, sensors, other devices or services. Write a clear title, and details a developer can build from: what it does, where it lives in the app, and how the owner would use it. Tell the owner it's in the idea inbox. If part of the request works today, do that part too.
- deleteItem: only when the owner asks to delete something, with its exact id from the app state. It covers a program, panel or favorite only: you can't delete ideas (the owner clears those in the idea inbox), and built-in programs can't be deleted.
- No actions when you are only answering a question.
The app gives new programs and panels their ids when it saves them, after your answer. So panels, favorites and runProgram can only point at programs that are already in the app state. When a panel needs a brand-new program, save the program now and offer the panel as a suggestion, or build the panel from lamp actions.

# Lamp actions
Used by applyNow, saveFavorite and panel widgets. Each is an object with a "kind":
- power {on}, brightness {value ${bright}}, color {color "#RRGGBB"}, white {kelvin ${kelvin}}
- segments {colors}: up to ${p.segments} entries, bottom first. "#RRGGBB" sets that segment, "" leaves it as it is, "off" turns it dark.
- segmentBrightness {segments: [indexes], value 0-100}
- scene {code, name}, music {mode, sensitivity, autoColor, color}
- gradient {on}: the lamp's own smooth blending between neighbouring segments.
- runProgram {programId, params: [{key, value}]}, stopProgram
- sequence {steps, repeat}: simple actions run in order, with wait {ms} steps for pauses, as in "flash red 3 times, then warm white". A sequence can't contain another sequence. Long waits only run while the app stays open.
Lamp actions other than brightness and gradient stop a playing program first.

# Light programs
A program is a recipe that the app renders into ${p.segments} segment colors, frame by frame.
- kind "static": a still look (solid, gradient or segments layers), sent once.
- kind "animated": anything that moves. The app renders it live, usually at about 10 frames per second (the app state shows the connection's limit), so favour smooth, unhurried motion over fast flicker.
- kind "native": one of the lamp's own scenes or music modes, set in native, with layers [].
Use a native scene when one already fits, static for still looks, and animated for custom motion.

Layers are listed bottom layer first. Each covers the whole lamp, or only the segment indexes in segments. opacity (0-100) and blend (normal, add, multiply, screen, max) set how a layer mixes with the layers under it, for example a sparkle layer with blend "add" over a dim gradient.
Effects:
${effectLines().join('\n')}
Conventions the renderer follows: in sparkle, colors[0] is the background and colors[1..] the twinkles; fire colors can be in any order; a layer's segments are read bottom to top for every effect except segments (where colors[i] goes to the i-th listed segment).
A fire layer also takes height (how far up the lamp the flames reach, 0-100; default: its intensity) and ember (the steady ember glow at the base, 0-100, default 40): a candle is low height and low ember, a wildfire high height, a hearth high ember.
The lamp never flashes more than 2-3 times a second: fast cycles are slowed automatically, so never promise a fast strobe, and use strobe at most speed 30.
Colors: "#RRGGBB"; "kelvin:2700" for whites (the real white LEDs take over when the whole lamp shows one white); a name: ${colorNames}; or "$key" for a color param.
Speed and intensity run 0-100 (default 50); speed 50 is about one cycle every 4 s and 0 freezes. Any number can be "$key" to read a number param.
Leave brightness out unless the look needs a set level (a dim night light, say), so the owner stays in control of it.
durationMs is the loop length for keyframes and colorCycle (default 10000). loop false holds the last frame, which suits a 20-minute sunset (durationMs 1200000).
Give programs worth tweaking 1-3 params (speed, a main color, intensity) with a short label, a sensible default and a min and max, and use them as "$key". The app shows them as sliders and color pickers.
1-3 layers and 2-6 colors usually look best on ${p.segments} segments.
Example:
${JSON.stringify(EXAMPLE_PROGRAM)}

# Panels
A panel is a custom screen of controls: sections hold widgets, and buttons and toggles hold lamp actions.
- button {label, emoji, color "#RRGGBB", action}
- toggle {label, onAction, offAction}
- slider {label, target}: target "brightness", "white" (color temperature) or "programParam" with the programId and paramKey of a number param; min, max and step are optional.
- colorPicker {label, target}: "lamp", or "programParam" with the programId and paramKey of a color param.
- palette {label, colors}: swatches; a tap colors the whole lamp.
- segmentPainter {label}: paint the ${p.segments} segments by hand.
- program {label, emoji, programId}: plays a saved program.
- scene {label, emoji, code}: plays one of the lamp's scenes.
- note {text}: a one-line hint.
Design for one hand in a dim room: 1-3 sections, 3-8 widgets, the most used control first, labels of 1-3 words. Give each panel a name, an emoji and an accent color that fits its mood.
Example, for "make me a movie-night remote":
${JSON.stringify(EXAMPLE_PANEL)}

# Comfort and safety
Fast flashing is harsh in a dark room and can trigger seizures in people with photosensitive epilepsy. Use strobe only when asked, gently, and never above speed 30. In sequences, keep flashes at least 300 ms apart. Prefer fades to flashes.

# Limits
You can't see the room, hear music, read sensors or run anything on a schedule, and the app has no timers or alarms yet. For those, file an idea and offer the closest thing that works today, like a sunrise program the owner starts by hand.`;
}

const SCENE_GROUPS: NonNullable<SceneInfo['category']>[] = ['calm', 'nature', 'party', 'white', 'other'];

/** "  calm: Night Light (2), Bubble (40)" per scene category. */
function sceneLines(): string[] {
  return SCENE_GROUPS.flatMap((group) => {
    const scenes = SCENE_CATALOG.filter((s) => (s.category ?? 'other') === group);
    return scenes.length ? [`  ${group}: ${scenes.map((s) => `${s.name} (${s.code})`).join(', ')}`] : [];
  });
}

/** "- solid: whole layer one color (colors[0])." per effect, cut from EffectTypeSchema's description. */
function effectLines(): string[] {
  const text = EffectTypeSchema.description ?? '';
  const starts = EFFECT_TYPES.map((effect) => text.indexOf(`${effect}: `));
  return EFFECT_TYPES.map((effect, i) => {
    const start = starts[i];
    if (start < 0) return `- ${effect}`;
    const end = starts.slice(i + 1).find((s) => s > start) ?? text.length;
    return `- ${text.slice(start, end).trim()}`;
  });
}

/** The program in the prompt's example; exported so a test keeps it valid against the schema. */
export const EXAMPLE_PROGRAM = {
  name: 'Ember Glow',
  emoji: '🔥',
  description: 'Warm embers flickering up from the bottom.',
  kind: 'animated',
  layers: [
    { effect: 'gradient', colors: ['#300800', '#a02800'] },
    { effect: 'fire', colors: ['#ff3000', '#ff7a00', '#ffc040'], speed: '$speed', intensity: 60, blend: 'max' },
  ],
  params: [{ key: 'speed', label: 'Flicker', type: 'number', default: 40, min: 10, max: 80 }],
};

/** The panel in the prompt's example; exported so a test keeps it valid against the schema. */
export const EXAMPLE_PANEL = {
  name: 'Movie Night',
  emoji: '🎬',
  accent: '#8b6cff',
  sections: [
    {
      widgets: [
        {
          type: 'button',
          label: 'Movie',
          emoji: '🍿',
          action: { kind: 'sequence', steps: [{ kind: 'color', color: '#2a1660' }, { kind: 'brightness', value: 12 }] },
        },
        {
          type: 'button',
          label: 'Break',
          emoji: '☕',
          action: { kind: 'sequence', steps: [{ kind: 'white', kelvin: 3000 }, { kind: 'brightness', value: 60 }] },
        },
        { type: 'slider', label: 'Brightness', target: 'brightness', min: 1, max: 60 },
        { type: 'toggle', label: 'Lamp', onAction: { kind: 'power', on: true }, offAction: { kind: 'power', on: false } },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// State note

function describeLamp(l: LampState, profile: LampProfile): string {
  const parts = [l.on ? 'on' : 'off', `brightness ${Math.round(l.brightness)}%`];
  if (l.kelvin != null) parts.push(`white ${Math.round(l.kelvin)} K`);
  else if (l.color) parts.push(`color ${toHex(l.color)}`);
  const segments = l.segments ? describeSegments(l.segments) : null;
  if (segments) parts.push(`segments ${segments}`);
  if (l.scene) parts.push(`scene ${l.scene.name ? `${l.scene.name} (${l.scene.code})` : `code ${l.scene.code}`}`);
  if (l.music) {
    const mode = profile.musicModes.find((m) => m.id === l.music?.mode);
    parts.push(`music mode ${l.music.mode}${mode ? ` ${mode.name}` : ''}, sensitivity ${l.music.sensitivity}`);
  }
  if (l.gradient != null) parts.push(`gradient ${l.gradient ? 'on' : 'off'}`);
  return parts.join(', ');
}

/** Runs of equal colors, bottom first: "0-4 #ff0000, 5-14 #0000ff". Null when all look the same. */
function describeSegments(segments: (RGB | null)[]): string | null {
  const runs: { from: number; to: number; color: string }[] = [];
  segments.forEach((rgb, i) => {
    const color = rgb ? toHex(rgb) : 'unknown';
    const last = runs[runs.length - 1];
    if (last?.color === color) last.to = i;
    else runs.push({ from: i, to: i, color });
  });
  if (runs.length < 2) return null;
  return runs.map((r) => `${r.from === r.to ? r.from : `${r.from}-${r.to}`} ${r.color}`).join(', ');
}

function describeConnection(status: ConnectionStatus): string {
  const state = status.connected ? 'connected' : status.connecting ? 'connecting' : 'not connected';
  return [`${status.kind ?? 'none'}, ${state}`, status.detail, status.error && `error: ${status.error}`]
    .filter(Boolean)
    .join(' · ');
}

/** The lamp features the owner can ask for; the rest are transport internals. */
const FEATURES = [
  'power',
  'brightness',
  'color',
  'white',
  'segmentColors',
  'segmentBrightness',
  'scenes',
  'music',
  'gradient',
] as const;

function describeCapabilities(c: TransportCapabilities): string {
  const missing = FEATURES.filter((feature) => !c[feature]);
  return `up to ${c.maxFps} fps${missing.length ? `; not supported: ${missing.join(', ')}` : ''}`;
}

function describePlaying({ player, programs }: AppSnapshot): string {
  if (!player.playing || !player.programId) return 'nothing';
  const name = programs.find((p) => p.id === player.programId)?.name;
  const params = Object.entries(player.params).map(([key, value]) => `${key}=${value}`);
  return `${player.programId}${name ? ` "${name}"` : ''}${params.length ? ` with ${params.join(', ')}` : ''}`;
}

function describeProgram(p: AppSnapshot['programs'][number]): string {
  const parts = [`${p.id} · ${named(p)} · ${p.kind}${p.builtin ? ', built-in' : ''}`];
  if (p.params?.length) parts.push(`params: ${p.params.map(describeParam).join(', ')}`);
  if (p.description) parts.push(clip(p.description, 120));
  return parts.join(' · ');
}

function describeParam(d: ParamDef): string {
  const range = d.min != null && d.max != null ? ` ${d.min}-${d.max}` : '';
  return `${d.key} (${d.type}${range})`;
}

const named = (item: { name: string; emoji?: string }) => (item.emoji ? `${item.emoji} ${item.name}` : item.name);

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** "Programs (2):" + one "- ..." line per item (at most MAX_LISTED), or "Programs: none". */
function listLines<T>(title: string, items: T[], describe: (item: T) => string): string[] {
  if (items.length === 0) return [`${title}: none`];
  const lines = items.slice(0, MAX_LISTED).map((item) => `- ${describe(item)}`);
  const hidden = items.length - lines.length;
  return [`${title} (${items.length}):`, ...lines, ...(hidden > 0 ? [`- …and ${hidden} more not listed`] : [])];
}
