/**
 * The Fire collection: four built-in programs on the renderer's fire effect (the flame model in
 * fire.ts), from a calm hearth to a wildfire, all flash-safe at 7, 14 and 15 segments. Nothing
 * here names a segment index or a segment count. Campfire is the default "Fire mode".
 */
import { PROGRAM_VERSION, type LightProgram, type ProgramSpec } from './program';

/** A Fire collection program: id `builtin-fire-<slug>`, tagged fire. */
function fire(slug: string, spec: ProgramSpec): LightProgram {
  return { id: `builtin-fire-${slug}`, version: PROGRAM_VERSION, createdBy: 'builtin', ...spec };
}

/** The four Fire collection programs, calm to wild. */
export const FIRE_COLLECTION: LightProgram[] = [
  fire('hearth', {
    name: 'Hearth',
    emoji: '♨',
    description: 'A low fire settled into deep embers, breathing slowly on the walls.',
    kind: 'animated',
    brightness: 80,
    fps: 20,
    params: [{ key: 'glow', label: 'Embers', type: 'number', default: 70, min: 20, max: 100, step: 5 }],
    tags: ['fire', 'cozy', 'evening', 'calm'],
    layers: [{ effect: 'fire', colors: [], speed: 30, intensity: 35, height: 45, ember: '$glow', seed: 101 }],
  }),
  fire('campfire', {
    name: 'Campfire',
    emoji: '🔥',
    description: 'A lively campfire: flames lick up the lamp, flare and settle over glowing embers.',
    kind: 'animated',
    brightness: 100,
    fps: 20,
    params: [{ key: 'height', label: 'Flame height', type: 'number', default: 65, min: 20, max: 100, step: 5 }],
    tags: ['fire', 'cozy', 'evening', 'nature'],
    layers: [{ effect: 'fire', colors: [], speed: 50, intensity: 60, height: '$height', ember: 45, seed: 7 }],
  }),
  fire('candle', {
    name: 'Candle',
    emoji: '🕯',
    description: 'One soft candle flame: a small, slow, steady glow for bedtime.',
    kind: 'animated',
    brightness: 45,
    fps: 15,
    params: [{ key: 'size', label: 'Flame', type: 'number', default: 30, min: 10, max: 60, step: 5 }],
    tags: ['fire', 'calm', 'sleep', 'bedroom'],
    layers: [{ effect: 'fire', colors: [], speed: 22, intensity: 20, height: '$size', ember: 25, seed: 31 }],
  }),
  fire('wildfire', {
    name: 'Wildfire',
    emoji: '⚡',
    description: 'Tall, fast flames that roar up the whole lamp with bright flares.',
    kind: 'animated',
    brightness: 100,
    fps: 20,
    params: [{ key: 'rage', label: 'Rage', type: 'number', default: 90, min: 40, max: 100, step: 5 }],
    tags: ['fire', 'party', 'wild'],
    layers: [{ effect: 'fire', colors: [], speed: 80, intensity: '$rage', height: 100, ember: 55, seed: 1979 }],
  }),
];
