/**
 * The Aurora collection: six built-in programs of polar light (hues 100-300: greens, teals,
 * blues and violets, with pale blue-tinted stars), in tour order: northern lights, polar curtain,
 * green veil, ionosphere, night sky with stars, dawn aurora. Slow drifting gradients and sparkle.
 * Nothing here names a segment index or count: positions are fractions of the lamp's height (a
 * static multiply gradient shapes where the light hangs). Calm by default: three slow programs,
 * one lively.
 */
import { PROGRAM_VERSION, type LightProgram, type ProgramSpec } from './program';

/** An Aurora collection program: id `builtin-aurora-<slug>`, tagged aurora. */
function aurora(slug: string, spec: ProgramSpec): LightProgram {
  return { id: `builtin-aurora-${slug}`, version: PROGRAM_VERSION, createdBy: 'builtin', ...spec };
}

/** The six Aurora collection programs, in tour order. */
export const AURORA_COLLECTION: LightProgram[] = [
  aurora('northern-lights', {
    name: 'Northern Lights',
    emoji: '🌌',
    description: 'Slow green ribbons drift above a dark horizon, fringed with violet at the very top.',
    kind: 'animated',
    brightness: 90,
    fps: 10,
    tags: ['aurora', 'nature', 'night', 'drift'],
    layers: [
      { effect: 'aurora', colors: ['#00ff8c', '#30ff60', '#00d1b2', '#20e0a0'], speed: 8, seed: 67 },
      { effect: 'gradient', colors: ['#404040', '#ffffff', '#ffffff', '#b0b0b0'], speed: 0, blend: 'multiply' },
      { effect: 'gradient', colors: ['#000000', '#000000', '#000000', '#200c40', '#7b3dff'], speed: 0, blend: 'add' },
      { effect: 'sparkle', colors: ['#000000', '#b8d8ff'], speed: 12, intensity: 8, seed: 59, blend: 'add', opacity: 70 },
    ],
  }),
  aurora('polar-curtain', {
    name: 'Polar Curtain',
    emoji: '🎐',
    description: 'A hanging curtain of green and blue light whose folds sway up and down, shimmering.',
    kind: 'animated',
    brightness: 90,
    fps: 10,
    tags: ['aurora', 'curtain', 'sway'],
    layers: [
      { effect: 'gradient', colors: ['#00ff8c', '#00ffd0', '#0050ff', '#00ffd0', '#00ff8c'], speed: 12, direction: 'bounce' },
      { effect: 'aurora', colors: ['#ffffff', '#b0b0b0', '#e0e0e0', '#808080'], speed: 12, seed: 43, blend: 'multiply', opacity: 50 },
      { effect: 'gradient', colors: ['#606060', '#c0c0c0', '#ffffff', '#ffffff'], speed: 0, blend: 'multiply' },
    ],
  }),
  aurora('green-veil', {
    name: 'Green Veil',
    emoji: '🍃',
    description: 'A soft veil of pure aurora green hangs from the top and fades toward the floor.',
    kind: 'animated',
    brightness: 80,
    fps: 10,
    tags: ['aurora', 'calm', 'green', 'bedroom'],
    layers: [
      { effect: 'aurora', colors: ['#00e070', '#00b868', '#30f0a0', '#00a060'], speed: 8, seed: 71 },
      { effect: 'gradient', colors: ['#505050', '#a0a0a0', '#ffffff'], speed: 0, blend: 'multiply' },
    ],
  }),
  aurora('ion-sky', {
    name: 'Ion Sky',
    emoji: '⚡',
    description: 'The upper air crackles: streaks of pale blue shoot up through violet, sparks everywhere.',
    kind: 'animated',
    brightness: 95,
    fps: 15,
    tags: ['aurora', 'energetic', 'storm', 'sparkle'],
    layers: [
      { effect: 'aurora', colors: ['#2040c0', '#5030d0', '#1a60b0', '#6a30ff'], speed: 10, seed: 27, opacity: 70 },
      { effect: 'meteor', colors: ['#60f0ff', '#2f80ff'], speed: 24, intensity: 30, direction: 'up', blend: 'add', opacity: 70 },
      { effect: 'sparkle', colors: ['#000000', '#c8a0ff', '#80ffd0'], speed: 28, intensity: 18, seed: 13, blend: 'add' },
    ],
  }),
  aurora('starry-night', {
    name: 'Starry Night',
    emoji: '🌠',
    description: 'A very dim navy sky where a few sharp blue-white stars brighten and fade.',
    kind: 'animated',
    brightness: 40,
    fps: 5,
    params: [{ key: 'stars', label: 'Stars', type: 'number', default: 12, min: 2, max: 30, step: 2 }],
    tags: ['aurora', 'calm', 'stars', 'sleep', 'bedroom'],
    layers: [
      { effect: 'gradient', colors: ['#061440', '#040c2c', '#020618'], speed: 0 },
      { effect: 'sparkle', colors: ['#000000', '#dce8ff', '#f0f4ff'], speed: 14, intensity: '$stars', seed: 37, blend: 'add' },
    ],
  }),
  aurora('dawn-aurora', {
    name: 'Dawn Aurora',
    emoji: '🌄',
    description: 'Pastel teal and lilac aurora under a sky that slowly brightens toward dawn and dims again.',
    kind: 'animated',
    durationMs: 180000,
    loop: true,
    brightness: 80,
    fps: 10,
    tags: ['aurora', 'calm', 'dawn', 'pastel', 'wake'],
    layers: [
      { effect: 'aurora', colors: ['#40ffb0', '#80e0ff', '#a0a0ff', '#60d0e0'], speed: 10, seed: 61 },
      { effect: 'gradient', colors: ['#000000', '#102030', '#204060'], speed: 0, blend: 'add' },
      {
        effect: 'keyframes',
        colors: ['#ffffff'],
        blend: 'multiply',
        keyframes: [
          { at: 0, colors: ['#585858'], easing: 'easeInOut' },
          { at: 0.5, colors: ['#ffffff'], easing: 'easeInOut' },
          { at: 1, colors: ['#585858'], easing: 'easeInOut' },
        ],
      },
    ],
  }),
];
