/**
 * The Trip collection: six built-in programs of slow, liquid, psychedelic colour. Everything here
 * moves by sliding and cross-fading, never by blinking: layers travel along the lamp at different
 * speeds and in opposite directions, so the colours fold through each other and the pattern never
 * visibly repeats. Flash-safe like every collection, and made for the lamp's streaming path, where
 * the lamp itself fades between frames.
 *
 * Nothing names a segment index or count: positions are fractions of the lamp's height.
 */
import { PROGRAM_VERSION, type LightProgram, type ProgramSpec } from './program';

/** A Trip collection program: id `builtin-trip-<slug>`, tagged trip. */
function trip(slug: string, spec: ProgramSpec): LightProgram {
  return { id: `builtin-trip-${slug}`, version: PROGRAM_VERSION, createdBy: 'builtin', ...spec };
}

/** The six Trip collection programs, in tour order. */
export const TRIP_COLLECTION: LightProgram[] = [
  trip('acid-river', {
    name: 'Acid River',
    emoji: '🌈',
    description: 'The whole spectrum flows up the lamp while soft dark ripples slide down through it.',
    kind: 'animated',
    brightness: 100,
    fps: 30,
    tags: ['trip', 'psychedelic', 'rainbow', 'flow'],
    layers: [
      { effect: 'rainbow', colors: [], speed: 22, direction: 'up' },
      { effect: 'gradient', colors: ['#ffffff', '#ffffff', '#383838', '#ffffff'], speed: 14, direction: 'down', blend: 'multiply' },
    ],
  }),
  trip('lava-melt', {
    name: 'Lava Melt',
    emoji: '🌋',
    description: 'Thick red, hot pink and orange melt downward as a deep violet swell rises slowly through them.',
    kind: 'animated',
    brightness: 100,
    fps: 30,
    tags: ['trip', 'psychedelic', 'red', 'calm', 'lava'],
    layers: [
      { effect: 'gradient', colors: ['#ff0000', '#ff0060', '#ff5a00', '#d00020', '#ff0000'], speed: 10, direction: 'down' },
      { effect: 'wave', colors: ['#5000c0', '#000000'], speed: 8, intensity: 60, direction: 'up', blend: 'screen', opacity: 40 },
    ],
  }),
  trip('kaleido-drift', {
    name: 'Kaleido Drift',
    emoji: '🔮',
    description: 'Jewel colours climb the lamp through tinted glass sliding the other way, folding into new colours where they meet.',
    kind: 'animated',
    brightness: 100,
    fps: 30,
    tags: ['trip', 'psychedelic', 'kaleidoscope', 'flow'],
    layers: [
      { effect: 'gradient', colors: ['#ff0040', '#ff00ff', '#4000ff', '#00c0ff', '#ff0040'], speed: 18, direction: 'up' },
      { effect: 'gradient', colors: ['#ffffff', '#ff50ff', '#ffffff', '#50ffff', '#ffffff'], speed: 11, direction: 'down', blend: 'multiply' },
    ],
  }),
  trip('liquid-mirror', {
    name: 'Liquid Mirror',
    emoji: '🪞',
    description: 'Magenta, cyan and gold slosh up and down the lamp like oil on water, with a slow shimmer on top.',
    kind: 'animated',
    brightness: 95,
    fps: 30,
    tags: ['trip', 'psychedelic', 'calm', 'oil', 'bedroom'],
    layers: [
      { effect: 'gradient', colors: ['#ff00c8', '#7000ff', '#00a0ff', '#00e5c0', '#80ff00', '#ffc400', '#ff3000', '#ff00c8'], speed: 9, direction: 'bounce' },
      { effect: 'aurora', colors: ['#ffffff', '#808080', '#e0e0e0', '#606060'], speed: 12, seed: 101, blend: 'multiply', opacity: 70 },
    ],
  }),
  trip('mind-bloom', {
    name: 'Mind Bloom',
    emoji: '🌺',
    description: 'A soft bloom of colour opens from the middle of the lamp and changes hue with every slow breath.',
    kind: 'animated',
    brightness: 95,
    fps: 30,
    tags: ['trip', 'psychedelic', 'calm', 'bloom', 'breathe'],
    layers: [
      { effect: 'colorCycle', colors: ['#ff0050', '#ff00ff', '#5000ff', '#00b0ff', '#00ff90', '#ffb000'], speed: 14 },
      { effect: 'gradient', colors: ['#707070', '#ffffff', '#707070'], speed: 0, blend: 'multiply' },
      { effect: 'aurora', colors: ['#ff0090', '#00e0ff', '#a000ff', '#ff6000'], speed: 10, seed: 103, opacity: 30 },
    ],
  }),
  trip('velvet-tunnel', {
    name: 'Velvet Tunnel',
    emoji: '🌀',
    description: 'Streaks of pink and electric blue fly past each other through a slowly turning violet haze.',
    kind: 'animated',
    brightness: 100,
    fps: 30,
    tags: ['trip', 'psychedelic', 'energetic', 'tunnel'],
    layers: [
      { effect: 'aurora', colors: ['#5000d0', '#9000ff', '#d000c0', '#3000a0'], speed: 12, seed: 107, opacity: 75 },
      { effect: 'meteor', colors: ['#ff0070', '#ff00d4'], speed: 20, intensity: 45, direction: 'up', blend: 'max' },
      { effect: 'meteor', colors: ['#00c8ff', '#2040ff'], speed: 13, intensity: 40, direction: 'down', blend: 'max' },
    ],
  }),
];
