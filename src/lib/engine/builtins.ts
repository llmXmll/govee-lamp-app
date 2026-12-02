/**
 * Built-in light programs shown on Home and in the Library. Ids are prefixed "builtin-".
 * Calm and pretty by default; the only strobe is slow (speed 30) and soft.
 */
import { PROGRAM_VERSION, type LightProgram, type ProgramSpec } from './program';
import { AURORA_COLLECTION } from './auroraCollection';
import { FIRE_COLLECTION } from './fireCollection';
import { NEON_COLLECTION } from './neonCollection';
import { OCEAN_COLLECTION } from './oceanCollection';
import { RED_COLLECTION } from './redCollection';
import { SUNSET_COLLECTION } from './sunsetCollection';

function builtin(slug: string, spec: ProgramSpec): LightProgram {
  return { id: `builtin-${slug}`, version: PROGRAM_VERSION, createdBy: 'builtin', ...spec };
}

/** Every built-in program, in display order: the everyday ones, then the Red, Fire, Ocean, Sunset, Neon and Aurora collections. */
export const BUILTIN_PROGRAMS: LightProgram[] = [
  builtin('warm-evening', {
    name: 'Warm Evening',
    emoji: '🕯️',
    description: 'A cozy, steady warm white for relaxed evenings.',
    kind: 'static',
    layers: [{ effect: 'solid', colors: ['kelvin:2700'] }],
    brightness: 60,
  }),
  builtin('rainbow-flow', {
    name: 'Rainbow Flow',
    emoji: '🌈',
    description: 'A gentle rainbow that slowly flows up the lamp.',
    kind: 'animated',
    layers: [{ effect: 'rainbow', colors: [], speed: '$pace' }],
    params: [{ key: 'pace', label: 'Speed', type: 'number', default: 20, min: 0, max: 100, step: 5 }],
  }),
  builtin('sunset-gradient', {
    name: 'Sunset Gradient',
    emoji: '🌅',
    description: 'A still sunset fading from glowing orange at the bottom to dusky violet at the top.',
    kind: 'static',
    layers: [{ effect: 'gradient', colors: ['#ff8c1a', '#ff5148', '#e0407a', '#8a3cff', '#2d2a8f'], speed: 0 }],
  }),
  builtin('ocean-wave', {
    name: 'Ocean Wave',
    emoji: '🌊',
    description: 'Soft blue waves rolling up the lamp over deep navy water.',
    kind: 'animated',
    layers: [{ effect: 'wave', colors: ['#2fd4ff', '#06246b'], speed: 25, intensity: 75 }],
  }),
  builtin('campfire', {
    name: 'Campfire',
    emoji: '🔥',
    description: 'A cozy fire flickering at the bottom of the lamp above glowing embers.',
    kind: 'animated',
    layers: [
      { effect: 'solid', colors: ['#1f0600'] },
      { effect: 'fire', colors: [], speed: 45, intensity: '$height', seed: 7 },
    ],
    params: [{ key: 'height', label: 'Flame height', type: 'number', default: 55, min: 10, max: 100, step: 5 }],
    fps: 20,
  }),
  builtin('aurora-night', {
    name: 'Aurora Night',
    emoji: '🌌',
    description: 'Northern lights drifting slowly, with a few twinkling stars.',
    kind: 'animated',
    layers: [
      { effect: 'aurora', colors: ['#00ff9c', '#00c9a7', '#2f7bff', '#8a3dff'], speed: 15, seed: 3 },
      { effect: 'sparkle', colors: ['off', '#dff1ff'], speed: 20, intensity: 12, seed: 11, blend: 'add' },
    ],
  }),
  builtin('starry-sparkle', {
    name: 'Starry Sparkle',
    emoji: '✨',
    description: 'White and golden stars twinkling on a deep night-blue sky.',
    kind: 'animated',
    layers: [{ effect: 'sparkle', colors: ['#060b2e', '#ffffff', '#ffd27a', '#9ecbff'], speed: 30, intensity: 35, seed: 21 }],
  }),
  builtin('calm-breathe', {
    name: 'Calm Breathe',
    emoji: '🧘',
    description: 'Slow, soothing breaths of blue, violet and teal light.',
    kind: 'animated',
    layers: [{ effect: 'breathe', colors: ['#4f7cff', '#8a5cff', '#2ec4b6'], speed: 18, intensity: 70 }],
  }),
  builtin('color-drift', {
    name: 'Color Drift',
    emoji: '🎨',
    description: 'The whole lamp slowly cross-fades through soft pastel colors.',
    kind: 'animated',
    layers: [{ effect: 'colorCycle', colors: ['#ff6b6b', '#ffb36b', '#ffe66b', '#6bffb8', '#6bc4ff', '#b36bff'] }],
    durationMs: 36000,
  }),
  builtin('meteor-shower', {
    name: 'Meteor Shower',
    emoji: '☄️',
    description: 'Shooting stars with glowing tails streaking down a dark night sky.',
    kind: 'animated',
    layers: [
      { effect: 'solid', colors: ['#03041a'] },
      { effect: 'meteor', colors: ['#ffffff', '#4fc3ff'], speed: 35, intensity: 60, direction: 'down' },
      { effect: 'meteor', colors: ['#ffe9a8', '#ff9f43'], speed: 22, intensity: 40, direction: 'down', blend: 'max' },
    ],
    fps: 20,
  }),
  builtin('party-chase', {
    name: 'Party Chase',
    emoji: '🎉',
    description: 'A bright magenta block racing up and down over electric blue.',
    kind: 'animated',
    layers: [{ effect: 'chase', colors: ['#ff2bd6', '#2a0bff'], speed: 50, intensity: 25, direction: 'bounce' }],
    fps: 20,
  }),
  builtin('slow-disco', {
    name: 'Slow Disco',
    emoji: '🪩',
    description: 'A dim, slowly turning rainbow with soft pink flashes that stay easy on the eyes.',
    kind: 'animated',
    layers: [
      { effect: 'rainbow', colors: [], speed: 12, opacity: 35 },
      { effect: 'strobe', colors: ['#ff7ae0'], speed: 30, opacity: 70, blend: 'screen' },
    ],
  }),
  builtin('reading-light', {
    name: 'Reading Light',
    emoji: '📖',
    description: 'Bright, neutral white that is easy on the eyes for reading.',
    kind: 'static',
    layers: [{ effect: 'solid', colors: ['kelvin:4000'] }],
    brightness: 100,
  }),
  builtin('night-light', {
    name: 'Night Light',
    emoji: '🌙',
    description: "The lamp's own soft night-light scene.",
    kind: 'native',
    layers: [],
    native: { kind: 'scene', code: 2, name: 'Night Light' },
  }),
  builtin('music-sync', {
    name: 'Music Sync',
    emoji: '🎵',
    description: 'The lamp listens to the room and pulses along with your music.',
    kind: 'native',
    layers: [],
    native: { kind: 'music', mode: 2, sensitivity: 60, autoColor: true },
  }),
  ...RED_COLLECTION,
  ...FIRE_COLLECTION,
  ...OCEAN_COLLECTION,
  ...SUNSET_COLLECTION,
  ...NEON_COLLECTION,
  ...AURORA_COLLECTION,
];

/** The built-in program with this id, or undefined. */
export function findBuiltin(id: string): LightProgram | undefined {
  return BUILTIN_PROGRAMS.find((p) => p.id === id);
}
