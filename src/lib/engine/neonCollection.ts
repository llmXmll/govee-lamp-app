/**
 * The Neon collection: six built-in programs in fully saturated tube light (saturation >= 85%,
 * hues 70-345: lime, cyan, blue, violet, magenta, hot pink), in tour order: a neon sign, a
 * cyberpunk alley, an arcade, a laser lane, a hot pink pulse, ultraviolet. The energetic set, yet
 * flash-safe: nothing switches the whole lamp faster than the renderer's limits, and the two
 * lively programs move light along the lamp instead of blinking it.
 *
 * Saturation rule: layers that overlap share a colour family with one channel at zero (magenta,
 * violet and blue-violet all have green = 0; cyan, blue and green have red = 0), so every blend,
 * fade and tail between them stays fully saturated; mixed families only meet over black.
 * Nothing names a segment index or count: positions are fractions of the lamp's height.
 */
import { PROGRAM_VERSION, type LightProgram, type ProgramSpec } from './program';

/** A Neon collection program: id `builtin-neon-<slug>`, tagged neon. */
function neon(slug: string, spec: ProgramSpec): LightProgram {
  return { id: `builtin-neon-${slug}`, version: PROGRAM_VERSION, createdBy: 'builtin', ...spec };
}

/** The six Neon collection programs, in tour order. */
export const NEON_COLLECTION: LightProgram[] = [
  neon('neon-sign', {
    name: 'Neon Sign',
    emoji: '🪧',
    description: 'Two tubes, magenta below and cyan above, stutter on, hold their glow and switch off.',
    kind: 'animated',
    durationMs: 20000,
    loop: true,
    brightness: 100,
    fps: 15,
    tags: ['neon', 'sign', 'cinema'],
    layers: [
      {
        effect: 'keyframes',
        colors: ['#ff00d4'],
        keyframes: [
          { at: 0, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 0, easing: 'step' },
          { at: 0.03, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 100, easing: 'step' },
          { at: 0.06, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 12, easing: 'step' },
          { at: 0.09, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 100, easing: 'step' },
          { at: 0.12, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 8, easing: 'step' },
          { at: 0.16, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 100, easing: 'linear' },
          { at: 0.88, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 100, easing: 'easeIn' },
          { at: 0.93, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 0, easing: 'step' },
          { at: 1, colors: ['#ff00d4', '#ff00d4', '#ff00d4', '#000000', '#00e5ff', '#00e5ff', '#00e5ff'], brightness: 0, easing: 'step' },
        ],
      },
    ],
  }),
  neon('cyber-alley', {
    name: 'Cyber Alley',
    emoji: '🌃',
    description: 'A rain-slick alley: violet haze, magenta rain streaking down, hot pink flickers.',
    kind: 'animated',
    brightness: 90,
    fps: 15,
    tags: ['neon', 'calm', 'cyberpunk', 'rain', 'night'],
    layers: [
      { effect: 'aurora', colors: ['#3000c0', '#7000ff', '#c000ff', '#4000a0'], speed: 10, seed: 19, opacity: 70 },
      { effect: 'gradient', colors: ['#ffffff', '#c0c0c0', '#707070', '#404040'], speed: 0, blend: 'multiply' },
      { effect: 'meteor', colors: ['#ff00d4', '#8000ff'], speed: 16, intensity: 30, direction: 'down', blend: 'max' },
      { effect: 'sparkle', colors: ['#000000', '#ff0080', '#ff00d4'], speed: 12, intensity: 6, seed: 29, blend: 'max', opacity: 80 },
    ],
  }),
  neon('arcade-floor', {
    name: 'Arcade Floor',
    emoji: '🕹️',
    description: 'Magenta, violet and electric-blue blocks race past each other up and down the lamp.',
    kind: 'animated',
    brightness: 100,
    fps: 20,
    tags: ['neon', 'energetic', 'arcade', 'party'],
    layers: [
      { effect: 'chase', colors: ['#ff00d4'], speed: 30, intensity: 25, direction: 'bounce' },
      { effect: 'chase', colors: ['#8000ff'], speed: 20, intensity: 20, direction: 'up' },
      { effect: 'chase', colors: ['#2000ff'], speed: 14, intensity: 20, direction: 'down' },
    ],
  }),
  neon('laser-lane', {
    name: 'Laser Lane',
    emoji: '🔦',
    description: 'Thin cyan and green beams shoot past each other along a near-black lane.',
    kind: 'animated',
    brightness: 100,
    fps: 20,
    tags: ['neon', 'energetic', 'laser', 'party'],
    layers: [
      { effect: 'solid', colors: ['#000814'] },
      { effect: 'meteor', colors: ['#00e5ff', '#0040ff'], speed: 26, intensity: 20, direction: 'up', blend: 'max' },
      { effect: 'meteor', colors: ['#00ff80', '#00a0ff'], speed: 18, intensity: 15, direction: 'down', blend: 'max' },
    ],
  }),
  neon('pink-pulse', {
    name: 'Pink Pulse',
    emoji: '💗',
    description: 'Hot pink swells and sinks over a violet undertow, once every twenty seconds.',
    kind: 'animated',
    brightness: 95,
    fps: 10,
    tags: ['neon', 'calm', 'pink', 'breathe'],
    layers: [
      { effect: 'aurora', colors: ['#6000c0', '#8000ff', '#5000a0', '#9000e0'], speed: 9, seed: 14, opacity: 70 },
      { effect: 'breathe', colors: ['#ff0080'], speed: 10, intensity: 70, blend: 'max' },
    ],
  }),
  neon('black-light', {
    name: 'Black Light',
    emoji: '🔮',
    description: 'Ultraviolet: deep indigo and violet drifting slowly, with a half-minute UV pulse, brighter at the floor.',
    kind: 'animated',
    brightness: 70,
    fps: 10,
    tags: ['neon', 'calm', 'ultraviolet', 'bedroom'],
    layers: [
      { effect: 'aurora', colors: ['#7000ff', '#9a10ff', '#b020ff', '#5000e0'], speed: 7, seed: 47 },
      { effect: 'breathe', colors: ['#9a10ff'], speed: 6, intensity: 60, blend: 'max' },
      { effect: 'gradient', colors: ['#ffffff', '#e0e0e0', '#b0b0b0', '#707070'], speed: 0, blend: 'multiply' },
    ],
  }),
];
