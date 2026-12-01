/**
 * The Sunset collection: six built-in programs in warm evening light (hues 0-50 and 280-345:
 * golds and oranges through pinks to violets, kelvin whites for the sun), in tour order: golden
 * hour, horizon band, afterglow, desert dusk, pink sky, last light. Nothing here names a segment
 * index or count: positions are fractions of the lamp's height (gradient and keyframe colors spread
 * bottom to top, a static multiply gradient as a mask). Calm by default: no energetic program.
 */
import { PROGRAM_VERSION, type LightProgram, type ProgramSpec } from './program';

/** A Sunset collection program: id `builtin-sunset-<slug>`, tagged sunset. */
function sunset(slug: string, spec: ProgramSpec): LightProgram {
  return { id: `builtin-sunset-${slug}`, version: PROGRAM_VERSION, createdBy: 'builtin', ...spec };
}

/** The six Sunset collection programs, in tour order. */
export const SUNSET_COLLECTION: LightProgram[] = [
  sunset('golden-hour', {
    name: 'Golden Hour',
    emoji: '🌇',
    description: 'Low golden sun: warm white at the floor rising into amber and soft gold.',
    kind: 'animated',
    brightness: 85,
    fps: 10,
    tags: ['sunset', 'calm', 'gold', 'cozy', 'evening'],
    layers: [
      { effect: 'gradient', colors: ['kelvin:2200', '#ffb000', '#ffd060'], speed: 0 },
      { effect: 'aurora', colors: ['#ffffff', '#d0d0d0', '#f0f0f0', '#b8b8b8'], speed: 8, seed: 33, blend: 'multiply', opacity: 40 },
    ],
  }),
  sunset('horizon-line', {
    name: 'Horizon Line',
    emoji: '🌅',
    description: 'A bright band of sun hangs a third of the way up, orange below it, violet dusk above.',
    kind: 'animated',
    durationMs: 120000,
    loop: true,
    brightness: 100,
    fps: 10,
    tags: ['sunset', 'horizon', 'slow', 'cinema'],
    layers: [
      {
        effect: 'keyframes',
        colors: ['#ffd27a'],
        keyframes: [
          { at: 0, colors: ['#ff5a3c', '#ff9a30', '#ffd27a', '#ff4f8a', '#c040ff', '#7a1aa0', '#2a0a3a'], easing: 'easeInOut' },
          { at: 0.5, colors: ['#ff9a30', '#ffd27a', '#ff4f8a', '#c040ff', '#7a1aa0', '#3a1050', '#2a0a3a'], easing: 'easeInOut' },
          { at: 1, colors: ['#ff5a3c', '#ff9a30', '#ffd27a', '#ff4f8a', '#c040ff', '#7a1aa0', '#2a0a3a'], easing: 'easeInOut' },
        ],
      },
    ],
  }),
  sunset('soft-afterglow', {
    name: 'Soft Afterglow',
    emoji: '🌆',
    description: 'The sun is gone: the whole lamp drifts from rose through orchid to violet and back.',
    kind: 'animated',
    durationMs: 60000,
    brightness: 75,
    fps: 10,
    tags: ['sunset', 'calm', 'afterglow', 'bedroom'],
    layers: [
      { effect: 'colorCycle', colors: ['#ff4f8a', '#e050c0', '#c848ff', '#e050c0'] },
      { effect: 'gradient', colors: ['#ffffff', '#d0d0d0', '#909090', '#505050'], speed: 0, blend: 'multiply' },
    ],
  }),
  sunset('desert-dusk', {
    name: 'Desert Dusk',
    emoji: '🏜️',
    description: 'Hot sand fading up into violet night, heat shimmering low and the first stars overhead.',
    kind: 'animated',
    brightness: 95,
    fps: 10,
    tags: ['sunset', 'desert', 'stars', 'nature'],
    layers: [
      { effect: 'sparkle', colors: ['#000000', '#ffd0ff', '#ffe0ff'], speed: 15, intensity: 12, seed: 53 },
      { effect: 'gradient', colors: ['#000000', '#000000', '#000000', '#404040', '#ffffff'], speed: 0, blend: 'multiply' },
      { effect: 'gradient', colors: ['#ff8a2a', '#ff7a30', '#ff6a40', '#e04a7a', '#c040b8', '#b038e0', '#401050'], speed: 0, blend: 'add' },
      { effect: 'aurora', colors: ['#ffffff', '#c8c8c8', '#e8e8e8', '#b0b0b0'], speed: 10, seed: 8, blend: 'multiply', opacity: 35 },
    ],
  }),
  sunset('pink-sky', {
    name: 'Pink Sky',
    emoji: '🌸',
    description: 'Cotton-candy clouds: rose, orchid and lilac drifting softly into each other.',
    kind: 'animated',
    brightness: 90,
    fps: 10,
    tags: ['sunset', 'pink', 'soft', 'clouds'],
    layers: [
      { effect: 'gradient', colors: ['#a03070', '#c040a0'], speed: 0 },
      { effect: 'aurora', colors: ['#ff6aa0', '#ff80c0', '#ff5ab8', '#e070ff'], speed: 14, seed: 12, blend: 'max' },
      { effect: 'wave', colors: ['#ffd0e0', '#000000'], speed: 8, intensity: 100, direction: 'up', blend: 'screen', opacity: 20 },
    ],
  }),
  sunset('last-light', {
    name: 'Last Light',
    emoji: '🕯️',
    description: 'A ten-minute wind-down from warm peach and amber to a faint ember at the floor.',
    kind: 'animated',
    durationMs: 600000,
    loop: false,
    brightness: '$peak',
    fps: 2,
    params: [{ key: 'peak', label: 'Start', type: 'number', default: 80, min: 20, max: 100, step: 5 }],
    tags: ['sunset', 'calm', 'sleep', 'wind-down', 'wellness'],
    layers: [
      {
        effect: 'keyframes',
        colors: ['#ff9a40'],
        keyframes: [
          { at: 0, colors: ['#ffb060', '#ff9a40', '#ff7a40', '#c04030'], easing: 'linear' },
          { at: 0.5, colors: ['#e06a20', '#b04a18', '#702810', '#301008'], easing: 'linear' },
          { at: 1, colors: ['#3a0c04', '#180402', '#080000', '#000000'], easing: 'linear' },
        ],
      },
    ],
  }),
];
