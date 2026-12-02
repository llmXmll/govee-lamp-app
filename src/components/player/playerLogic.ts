/**
 * Pure helpers behind the player page (the collection screen's header and the program screen):
 * the setlist's kind labels, the loop progress bar, prev / next through a setlist and the
 * "How it's made" lines. No React Native imports.
 */
import { loopLengthMs } from '@/lib/engine/loopLength';
import { defaultParamValues } from '@/lib/engine/normalize';
import type { LightProgram, Layer, NumValue, ParamValues, ProgramSpec } from '@/lib/engine/program';
import type { Favorite } from '@/lib/lamp/actions';

/** The reference page's bar: one dash per twelfth of the loop. */
export const PROGRESS_DASHES = 12;

/** "Music mode" / "Lamp scene" / "Still" / "Animated": the setlist card's subtitle. */
export function kindLabel(program: ProgramSpec): string {
  if (program.kind === 'native') return program.native?.kind === 'music' ? 'Music mode' : 'Lamp scene';
  return program.kind === 'static' ? 'Still' : 'Animated';
}

/**
 * Where the program is in its loop, 0-1, from the player's `startedAt` on the player's clock, or
 * null when the bar should show every dash lit (a native or still program, a frozen one, nothing
 * started). The loop is as long as the renderer makes it (engine loopLengthMs) with `params`,
 * the values the player runs with (default: the program's own).
 */
export function loopProgress(program: ProgramSpec, startedAt: number | null, now: number, params: ParamValues = defaultParamValues(program)): number | null {
  if (program.kind !== 'animated' || startedAt === null) return null;
  const duration = loopLengthMs(program, params);
  if (duration === null) return null;
  const elapsed = Math.max(0, now - startedAt);
  if (program.loop === false) return Math.min(1, elapsed / duration);
  return (elapsed % duration) / duration;
}

/** The program `dir` steps (+1 next, -1 previous) from `currentId` in `setlist`, wrapping; the first when current is unknown. */
export function neighbour(setlist: LightProgram[], currentId: string | null, dir: 1 | -1): LightProgram | null {
  if (setlist.length === 0) return null;
  const index = currentId === null ? -1 : setlist.findIndex((p) => p.id === currentId);
  if (index < 0) return setlist[0];
  return setlist[(index + dir + setlist.length) % setlist.length];
}

/** The saved favourite that plays exactly this program, if any (the header's heart). */
export function favoriteFor(favorites: Favorite[], programId: string): Favorite | undefined {
  return favorites.find((f) => f.action.kind === 'runProgram' && f.action.programId === programId);
}

/** Seconds with at most one decimal ("4", "2.5"). */
const formatSeconds = (ms: number) => String(Math.round(ms / 100) / 10);

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function number(program: ProgramSpec, label: string, value: NumValue | undefined): string | null {
  if (value === undefined) return null;
  if (typeof value === 'number') return `${label} ${value}`;
  const key = value.slice(1);
  const param = program.params?.find((p) => p.key === key);
  return `${label} from the ${param?.label ?? key} param`;
}

function layerLine(program: ProgramSpec, layer: Layer, index: number): string {
  const parts: string[] = [];
  if (layer.colors.length > 0) parts.push(`in ${layer.colors.join(', ')}`);
  const numbers = [
    number(program, 'speed', layer.speed),
    number(program, 'intensity', layer.intensity),
    number(program, 'height', layer.height),
    number(program, 'ember', layer.ember),
    number(program, 'opacity', layer.opacity),
  ].filter((s): s is string => s !== null);
  if (numbers.length > 0) parts.push(`(${numbers.join(', ')})`);
  if (layer.direction && layer.direction !== 'up') parts.push(`moving ${layer.direction}`);
  if (layer.segments && layer.segments.length > 0) parts.push(`on segments ${layer.segments.map((s) => s + 1).join(', ')}`);
  if (layer.keyframes && layer.keyframes.length > 0) parts.push(`over ${layer.keyframes.length} keyframes`);
  if (layer.blend && layer.blend !== 'normal') parts.push(layer.blend === 'add' ? 'added on top' : `blended as ${layer.blend}`);
  return `${index + 1}. ${capital(layer.effect)} ${parts.join(' ')}`.trim();
}

/** "How it's made": one line per layer, bottom layer first; a native program in one line. */
export function describeLayers(program: ProgramSpec, params: ParamValues = defaultParamValues(program)): string[] {
  if (program.kind === 'native') {
    const native = program.native;
    if (native?.kind === 'music') {
      const color = native.autoColor ? 'auto colour' : native.color ? `colour ${native.color}` : 'the lamp colour';
      return [`Music mode ${native.mode}, sensitivity ${native.sensitivity}, ${color}: the lamp's mic drives it.`];
    }
    return [`The lamp's own scene ${native?.name ?? ''}${native?.kind === 'scene' ? ` (code ${native.code})` : ''}.`.replace('  ', ' ')];
  }
  const lines = program.layers.map((layer, i) => layerLine(program, layer, i));
  const length = loopLengthMs(program, params);
  const loop =
    program.kind !== 'animated' ? 'Sent once as a still' : length === null ? 'Holds still (speed 0)' : `Loops every ${formatSeconds(length)} s${program.loop === false ? ', then holds' : ''}`;
  const brightness = number(program, 'brightness', program.brightness);
  return [...lines, `${loop}${brightness ? `, ${brightness}` : ''}.`];
}
