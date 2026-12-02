/**
 * The Ocean collection: six built-in programs in blue-green water light (hues 170-250, with
 * tinted foam whites), in tour order: deep water, tide, bioluminescence, surf foam, abyss, lagoon.
 * Nothing here names a segment index or count: positions are fractions of the lamp's height
 * (gradients and keyframe colors spread bottom to top, a static multiply gradient as a mask where
 * an effect should reach only part of the lamp). Calm by default: four slow programs, one lively.
 */
import { PROGRAM_VERSION, type LightProgram, type ProgramSpec } from './program';

/** An Ocean collection program: id `builtin-ocean-<slug>`, tagged ocean. */
function ocean(slug: string, spec: ProgramSpec): LightProgram {
  return { id: `builtin-ocean-${slug}`, version: PROGRAM_VERSION, createdBy: 'builtin', ...spec };
}

/** The six Ocean collection programs, in tour order. */
export const OCEAN_COLLECTION: LightProgram[] = [
  ocean('deep-water', {
    name: 'Deep Water',
    emoji: '🌊',
    description: 'Looking up from under the sea: a bright crest of sunlight rolls across the top, darkening to the floor.',
    kind: 'animated',
    brightness: 75,
    fps: 10,
    tags: ['ocean', 'calm', 'water', 'bedroom'],
    layers: [
      { effect: 'aurora', colors: ['#0a3a8c', '#1470e0', '#2a8cff', '#0c4ca8'], speed: 8, seed: 5 },
      { effect: 'wave', colors: ['#4ab0ff', '#000000'], speed: 6, intensity: 100, direction: 'down', blend: 'add', opacity: 80 },
      { effect: 'gradient', colors: ['#202020', '#505050', '#a0a0a0', '#ffffff'], speed: 0, blend: 'multiply' },
    ],
  }),
  ocean('slow-tide', {
    name: 'Slow Tide',
    emoji: '🌙',
    description: 'Long blue swells roll up the lamp and ebb away, slow enough to breathe with.',
    kind: 'animated',
    brightness: 80,
    fps: 10,
    params: [{ key: 'pace', label: 'Pace', type: 'number', default: 12, min: 4, max: 30, step: 2 }],
    tags: ['ocean', 'calm', 'tide', 'breathe', 'bedroom'],
    layers: [
      { effect: 'wave', colors: ['#1e78e6', '#02102e'], speed: '$pace', intensity: 90, direction: 'up' },
      { effect: 'wave', colors: ['#0a4fd6', '#000000'], speed: 7, intensity: 100, direction: 'down', blend: 'add', opacity: 45 },
      { effect: 'gradient', colors: ['#021432', '#010a1e', '#000510'], speed: 0, blend: 'add' },
    ],
  }),
  ocean('sea-fire', {
    name: 'Sea Fire',
    emoji: '✨',
    description: 'Bioluminescence: cyan sparks drift through near-black water over a faint teal glow.',
    kind: 'animated',
    brightness: 90,
    fps: 10,
    params: [{ key: 'sparks', label: 'Sparks', type: 'number', default: 28, min: 8, max: 60, step: 4 }],
    tags: ['ocean', 'sparkle', 'night', 'nature'],
    layers: [
      { effect: 'aurora', colors: ['#00202c', '#003a4a', '#001a28', '#00303a'], speed: 10, seed: 9 },
      { effect: 'sparkle', colors: ['#000000', '#19f0ff', '#00e0c8', '#7af4ff'], speed: 22, intensity: '$sparks', seed: 31, blend: 'add' },
      { effect: 'sparkle', colors: ['#000000', '#c8feff'], speed: 16, intensity: 4, seed: 77, blend: 'add', opacity: 70 },
    ],
  }),
  ocean('surf-foam', {
    name: 'Surf Foam',
    emoji: '🏄',
    description: 'Bright surf: foam-white crests ride up over rolling turquoise and deep blue.',
    kind: 'animated',
    brightness: 100,
    fps: 15,
    tags: ['ocean', 'energetic', 'surf', 'daylight'],
    layers: [
      { effect: 'wave', colors: ['#d8f6ff', '#0a5ad0'], speed: 25, intensity: 85, direction: 'up' },
      { effect: 'wave', colors: ['#28c8f0', '#000000'], speed: 18, intensity: 100, direction: 'down', blend: 'add', opacity: 50 },
      { effect: 'gradient', colors: ['#ffffff', '#e0e0e0', '#a0a0a0', '#707070'], speed: 0, blend: 'multiply' },
    ],
  }),
  ocean('still-abyss', {
    name: 'Still Abyss',
    emoji: '🐚',
    description: 'A whisper-dim pool of deep blue at the floor, breathing once every forty seconds.',
    kind: 'animated',
    brightness: '$glow',
    fps: 5,
    params: [{ key: 'glow', label: 'Glow', type: 'number', default: 20, min: 1, max: 40, step: 1 }],
    tags: ['ocean', 'calm', 'night', 'sleep', 'bedroom'],
    layers: [
      { effect: 'breathe', colors: ['#1a4cff'], speed: 5, intensity: 45 },
      { effect: 'gradient', colors: ['#ffffff', '#c0c0c0', '#606060', '#202020', '#000000'], speed: 0, blend: 'multiply' },
      { effect: 'gradient', colors: ['#06105a', '#040a3a', '#020620', '#000000'], speed: 0, blend: 'max' },
    ],
  }),
  ocean('clear-lagoon', {
    name: 'Clear Lagoon',
    emoji: '🐠',
    description: 'Sunlit turquoise shallows drifting slowly, with glints of light on the water.',
    kind: 'animated',
    brightness: 100,
    fps: 10,
    tags: ['ocean', 'lagoon', 'daylight', 'bright'],
    layers: [
      { effect: 'gradient', colors: ['#00e8d8', '#16d6f0', '#1aa0ff', '#16d6f0', '#00e8d8'], speed: 10, direction: 'up' },
      { effect: 'aurora', colors: ['#000000', '#003a40', '#000000', '#002838'], speed: 9, seed: 17, blend: 'add' },
      { effect: 'sparkle', colors: ['#000000', '#e0ffff'], speed: 20, intensity: 14, seed: 41, blend: 'add', opacity: 60 },
    ],
  }),
];
