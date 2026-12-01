/**
 * Makes any program-like input safe to render (pure): fills defaults, clamps numbers, drops
 * unknown effects / unparseable colors, and reports every change as a warning. Never throws.
 *
 * A valid program passes through unchanged (LightProgram metadata such as id and createdBy is
 * kept), and normalizing a normalized program changes nothing. Limits come from the lamp profile
 * (15 segments, 2000-9000 K, music modes 1-6).
 */
import { clamp, parseColorValue } from '../color';
import { H8076_PROFILE } from '../govee/profile';
import {
  EFFECT_TYPES,
  type EffectType,
  type Keyframe,
  type Layer,
  type LightProgram,
  type NativeProgram,
  type NumValue,
  type ParamDef,
  type ParamValues,
  type ProgramSpec,
} from './program';
import { FALLBACK_COLOR, PROGRAM_RANGES, effectNeedsColors } from './render';

type Warn = (message: string) => void;
type Range = { min: number; max: number };
/** Param keys usable as "$key", by type. */
type Refs = { color: Set<string>; number: Set<string> };
type Meta = Partial<Pick<LightProgram, 'id' | 'version' | 'createdBy' | 'createdAt' | 'updatedAt'>>;

const SEGMENTS = H8076_PROFILE.segments;
const MUSIC_MODE_IDS = H8076_PROFILE.musicModes.map((m) => m.id);
const MAX_LAYERS = 8;
const MAX_KEYFRAMES = 32;
const MAX_PARAMS = 12;
const MAX_NAME = 60;
const MAX_DESCRIPTION = 300;
const DEFAULT_NAME = 'Untitled';
const DEFAULT_SENSITIVITY = 50;

const EFFECTS: ReadonlySet<unknown> = new Set(EFFECT_TYPES);
const STATIC_EFFECTS: ReadonlySet<EffectType> = new Set<EffectType>(['solid', 'gradient', 'segments']);
const DIRECTIONS: ReadonlySet<unknown> = new Set(['up', 'down', 'bounce']);
const BLENDS: ReadonlySet<unknown> = new Set(['normal', 'add', 'multiply', 'screen', 'max']);
const EASINGS: ReadonlySet<unknown> = new Set(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step']);
const PARAM_TYPES: ReadonlySet<unknown> = new Set(['color', 'number', 'boolean']);
const CREATORS: ReadonlySet<unknown> = new Set(['ai', 'user', 'builtin']);

const PROGRAM_KEYS = new Set([
  'name',
  'emoji',
  'description',
  'kind',
  'layers',
  'native',
  'durationMs',
  'loop',
  'brightness',
  'fps',
  'params',
  'tags',
  'id',
  'version',
  'createdBy',
  'createdAt',
  'updatedAt',
]);
const LAYER_KEYS = new Set([
  'effect',
  'colors',
  'speed',
  'intensity',
  'direction',
  'segments',
  'opacity',
  'blend',
  'keyframes',
  'seed',
]);
const KEYFRAME_KEYS = new Set(['at', 'colors', 'brightness', 'easing']);
const PARAM_KEYS = new Set(['key', 'label', 'type', 'default', 'min', 'max', 'step']);
const SCENE_KEYS = new Set(['kind', 'code', 'name']);
const MUSIC_KEYS = new Set(['kind', 'mode', 'sensitivity', 'autoColor', 'color']);

/** Any input -> a program renderFrame can draw, plus one plain-English warning per change. Never throws. */
export function normalizeProgram(input: unknown): { program: ProgramSpec; warnings: string[] } {
  const warnings: string[] = [];
  const warn: Warn = (message) => {
    if (!warnings.includes(message)) warnings.push(message);
  };
  try {
    if (!isRecord(input)) {
      warn(`Expected a light program but got ${describe(input)}; using plain warm white.`);
      return { program: defaultProgram(), warnings };
    }
    return { program: normalizeSpec(input, warn), warnings };
  } catch {
    warn('Could not read the program; using plain warm white.');
    return { program: defaultProgram(), warnings };
  }
}

/** { [param.key]: param.default } for every param of the program. */
export function defaultParamValues(program: ProgramSpec): ParamValues {
  const values: ParamValues = {};
  const params: unknown[] = isRecord(program) && Array.isArray(program.params) ? program.params : [];
  for (const p of params) {
    if (!isRecord(p) || typeof p.key !== 'string' || Object.prototype.hasOwnProperty.call(values, p.key)) continue;
    if (typeof p.default === 'string' || typeof p.default === 'number' || typeof p.default === 'boolean') {
      values[p.key] = p.default;
    }
  }
  return values;
}

function defaultProgram(): ProgramSpec {
  return { name: DEFAULT_NAME, kind: 'static', layers: [defaultLayer()] };
}

function defaultLayer(): Layer {
  return { effect: 'solid', colors: [FALLBACK_COLOR] };
}

function normalizeSpec(input: Record<string, unknown>, warn: Warn): ProgramSpec {
  ignoreUnknownKeys(input, PROGRAM_KEYS, '', warn);
  const meta = normalizeMeta(input, warn);
  const params = normalizeParams(input.params, warn);
  const refs: Refs = {
    color: new Set(params?.filter((p) => p.type === 'color').map((p) => p.key)),
    number: new Set(params?.filter((p) => p.type === 'number').map((p) => p.key)),
  };
  let layers = normalizeLayers(input.layers, refs, warn);
  let native = normalizeNative(input.native, refs, warn);

  let kind: ProgramSpec['kind'];
  if (input.kind === 'native') {
    kind = native ? 'native' : inferKind(layers);
    if (!native) warn(`Kind "native" needs a scene or music setting; using "${kind}".`);
  } else if (input.kind === 'static' || input.kind === 'animated') {
    kind = native && layers.length === 0 ? 'native' : input.kind;
    if (kind !== input.kind) warn(`Kind "${input.kind}" has no layers but a ${native?.kind} setting; using "native".`);
  } else {
    kind = native ? 'native' : inferKind(layers);
    warn(`${input.kind == null ? 'Missing kind' : `Unknown kind ${describe(input.kind)}`}; using "${kind}".`);
  }
  // A native program plays the lamp's own scene or music (layers: []); only it keeps `native`.
  if (kind === 'native' && layers.length > 0) {
    layers = [];
    warn(`Kind "native" plays the lamp's own ${native?.kind}; removed the layers.`);
  }
  if (kind !== 'native' && native) {
    warn(`The ${native.kind} setting only applies to kind "native"; removed.`);
    native = undefined;
  }
  if (kind !== 'native' && layers.length === 0) {
    layers = [defaultLayer()];
    warn('Nothing to draw; added a warm white layer.');
  }

  const program: ProgramSpec = { ...meta, name: normalizeName(input.name, warn), kind, layers };
  const emoji = optionalText(input.emoji, 'Emoji', Infinity, warn);
  if (emoji !== undefined) program.emoji = emoji;
  const description = optionalText(input.description, 'Description', MAX_DESCRIPTION, warn);
  if (description !== undefined) program.description = description;
  if (native) program.native = native;
  const durationMs = normalizeNumber(input.durationMs, PROGRAM_RANGES.durationMs, 'durationMs', warn);
  if (durationMs !== undefined) program.durationMs = durationMs;
  if (input.loop != null) {
    if (typeof input.loop === 'boolean') program.loop = input.loop;
    else warn(`loop ${describe(input.loop)} is not true or false; using the default (true).`);
  }
  const brightness = normalizeNumValue(input.brightness, PROGRAM_RANGES.brightness, 'Brightness', refs, warn);
  if (brightness !== undefined) program.brightness = brightness;
  const fps = normalizeNumber(input.fps, PROGRAM_RANGES.fps, 'fps', warn);
  if (fps !== undefined) program.fps = fps;
  if (params) program.params = params;
  const tags = normalizeTags(input.tags, warn);
  if (tags) program.tags = tags;
  return program;
}

function inferKind(layers: Layer[]): 'static' | 'animated' {
  return layers.some((l) => !STATIC_EFFECTS.has(l.effect)) ? 'animated' : 'static';
}

function normalizeMeta(input: Record<string, unknown>, warn: Warn): Meta {
  const meta: Meta = {};
  if (input.id != null) {
    if (typeof input.id === 'string') meta.id = input.id;
    else warn(`id ${describe(input.id)} is not text; removed.`);
  }
  if (input.version != null) {
    if (isFiniteNumber(input.version)) meta.version = input.version;
    else warn(`version ${describe(input.version)} is not a number; removed.`);
  }
  if (input.createdBy != null) {
    if (CREATORS.has(input.createdBy)) meta.createdBy = input.createdBy as Meta['createdBy'];
    else warn(`createdBy ${describe(input.createdBy)} is not ai, user or builtin; removed.`);
  }
  for (const key of ['createdAt', 'updatedAt'] as const) {
    const value = input[key];
    if (value == null) continue;
    if (isFiniteNumber(value)) meta[key] = value;
    else warn(`${key} ${describe(value)} is not a number; removed.`);
  }
  return meta;
}

function normalizeName(value: unknown, warn: Warn): string {
  if (typeof value !== 'string' || value.trim() === '') {
    warn(`${value == null ? 'Missing name' : `Name ${describe(value)} is not usable`}; using "${DEFAULT_NAME}".`);
    return DEFAULT_NAME;
  }
  return optionalText(value, 'Name', MAX_NAME, warn) ?? DEFAULT_NAME;
}

function optionalText(value: unknown, what: string, max: number, warn: Warn): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') {
    warn(`${what} ${describe(value)} is not text; removed.`);
    return undefined;
  }
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  warn(`${what} shortened to ${max} characters.`);
  return chars.slice(0, max).join('');
}

function normalizeTags(value: unknown, warn: Warn): string[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) {
    warn('Tags must be a list of words; removed.');
    return undefined;
  }
  const tags = value.filter((t): t is string => typeof t === 'string');
  if (tags.length !== value.length) warn('Removed tags that are not text.');
  return tags;
}

// ---------------------------------------------------------------------------------------------
// Params

function normalizeParams(value: unknown, warn: Warn): ParamDef[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) {
    warn(`Params must be a list; ignored ${describe(value)}.`);
    return undefined;
  }
  const out: ParamDef[] = [];
  value.forEach((raw, i) => {
    const def = normalizeParam(raw, i, warn);
    if (!def) return;
    if (out.some((p) => p.key === def.key)) warn(`Param "${def.key}" is defined twice; kept the first.`);
    else out.push(def);
  });
  if (out.length > MAX_PARAMS) {
    warn(`Only the first ${MAX_PARAMS} of ${out.length} params are kept.`);
    out.length = MAX_PARAMS;
  }
  return out;
}

function normalizeParam(raw: unknown, index: number, warn: Warn): ParamDef | null {
  if (!isRecord(raw)) {
    warn(`Param ${index + 1} (${describe(raw)}) is not a parameter; removed.`);
    return null;
  }
  let key = typeof raw.key === 'string' ? raw.key : '';
  if (key.startsWith('$')) {
    const bare = key.replace(/^\$+/, '');
    warn(`Param "${key}": keys are written without "$"; using "${bare}".`);
    key = bare;
  }
  if (key === '') {
    warn(`Param ${index + 1} has no key; removed.`);
    return null;
  }
  const where = `Param "${key}"`;
  ignoreUnknownKeys(raw, PARAM_KEYS, where, warn);

  let type = raw.type as ParamDef['type'];
  if (!PARAM_TYPES.has(type)) {
    const inferred = inferParamType(raw.default);
    if (!inferred) {
      warn(`${where}: type ${describe(raw.type)} is unknown; removed.`);
      return null;
    }
    warn(`${where}: type ${describe(raw.type)} is unknown; using "${inferred}".`);
    type = inferred;
  }

  let label = raw.label;
  if (typeof label !== 'string' || label.trim() === '') {
    warn(`${where}: missing label; using "${key}".`);
    label = key;
  }

  const range: Partial<Pick<ParamDef, 'min' | 'max' | 'step'>> = {};
  for (const field of ['min', 'max', 'step'] as const) {
    const v = raw[field];
    if (v == null) continue;
    if (isFiniteNumber(v) && (field !== 'step' || v > 0)) range[field] = v;
    else warn(`${where}: ${field} ${describe(v)} is not usable; removed.`);
  }
  if (range.min !== undefined && range.max !== undefined && range.min > range.max) {
    [range.min, range.max] = [range.max, range.min];
    warn(`${where}: min and max were swapped.`);
  }

  const def: ParamDef = { key, label: label as string, type, default: coerceDefault(raw.default, type, range, where, warn) };
  return { ...def, ...range };
}

function inferParamType(value: unknown): ParamDef['type'] | null {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') {
    if (parseColorValue(value)) return 'color';
    if (toNumber(value) !== null) return 'number';
  }
  return null;
}

function coerceDefault(
  value: unknown,
  type: ParamDef['type'],
  range: { min?: number; max?: number },
  where: string,
  warn: Warn,
): ParamDef['default'] {
  if (type === 'boolean') {
    if (typeof value === 'boolean') return value;
    const coerced =
      typeof value === 'string' ? value.trim().toLowerCase() === 'true' : typeof value === 'number' && value !== 0;
    warn(`${where}: default ${describe(value)} changed to ${coerced}.`);
    return coerced;
  }
  if (type === 'color') {
    const result = normalizeColor(value, null, `${where}: default`, warn);
    if ('color' in result) return result.color;
    warn(`${where}: default ${result.problem}; using "${FALLBACK_COLOR}".`);
    return FALLBACK_COLOR;
  }
  const lo = range.min ?? -Infinity;
  const hi = range.max ?? Infinity;
  const n = toNumber(value);
  if (n === null) {
    const fallback = clamp(0, lo, hi);
    warn(`${where}: default ${describe(value)} is not a number; using ${fallback}.`);
    return fallback;
  }
  if (typeof value !== 'number') warn(`${where}: default ${describe(value)} changed to the number ${n}.`);
  const clamped = clamp(n, lo, hi);
  if (clamped !== n) warn(`${where}: default ${n} moved into its range (${clamped}).`);
  return clamped;
}

// ---------------------------------------------------------------------------------------------
// Layers

function normalizeLayers(value: unknown, refs: Refs, warn: Warn): Layer[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    warn(`Layers must be a list; ignored ${describe(value)}.`);
    return [];
  }
  if (value.length > MAX_LAYERS) warn(`Only the first ${MAX_LAYERS} of ${value.length} layers are kept.`);
  const layers: Layer[] = [];
  value.slice(0, MAX_LAYERS).forEach((raw, i) => {
    const layer = normalizeLayer(raw, `Layer ${i + 1}`, refs, warn);
    if (layer) layers.push(layer);
  });
  return layers;
}

function normalizeLayer(raw: unknown, where: string, refs: Refs, warn: Warn): Layer | null {
  if (!isRecord(raw)) {
    warn(`${where} (${describe(raw)}) is not a layer; removed.`);
    return null;
  }
  ignoreUnknownKeys(raw, LAYER_KEYS, where, warn);

  let effect: EffectType = 'solid';
  if (EFFECTS.has(raw.effect)) effect = raw.effect as EffectType;
  else warn(`${where}: unknown effect ${describe(raw.effect)}; using "solid".`);

  const segments = normalizeSegments(raw.segments, where, warn);
  if (segments === null) return null;

  let keyframes = normalizeKeyframes(raw.keyframes, where, refs, warn);
  if (effect === 'keyframes' && !keyframes?.length) {
    effect = 'colorCycle';
    keyframes = undefined;
    warn(`${where}: effect "keyframes" has no usable keyframes; using "colorCycle".`);
  }

  let colors = normalizeColors(raw.colors, where, refs, warn, effect === 'segments');
  if (colors.length === 0 && effectNeedsColors(effect)) {
    colors = [FALLBACK_COLOR];
    warn(`${where}: no usable colors for "${effect}"; using warm white.`);
  }

  const layer: Layer = { effect, colors };
  for (const field of ['speed', 'intensity', 'opacity'] as const) {
    const v = normalizeNumValue(raw[field], PROGRAM_RANGES.percent, `${where}: ${field}`, refs, warn);
    if (v !== undefined) layer[field] = v;
  }
  if (raw.direction != null) {
    if (DIRECTIONS.has(raw.direction)) layer.direction = raw.direction as Layer['direction'];
    else warn(`${where}: direction ${describe(raw.direction)} is unknown; using "up".`);
  }
  if (segments) layer.segments = segments;
  if (raw.blend != null) {
    if (BLENDS.has(raw.blend)) layer.blend = raw.blend as Layer['blend'];
    else warn(`${where}: blend ${describe(raw.blend)} is unknown; using "normal".`);
  }
  if (keyframes) layer.keyframes = keyframes;
  if (raw.seed != null) {
    if (isFiniteNumber(raw.seed)) layer.seed = raw.seed;
    else warn(`${where}: seed ${describe(raw.seed)} is not a number; removed.`);
  }
  return layer;
}

/** Valid indexes in order (undefined = whole lamp), or null when none is valid (the layer is removed). */
function normalizeSegments(value: unknown, where: string, warn: Warn): number[] | undefined | null {
  if (value == null) return undefined;
  if (!Array.isArray(value)) {
    warn(`${where}: segments must be a list of indexes; using the whole lamp.`);
    return undefined;
  }
  const kept: number[] = [];
  const outside: string[] = [];
  let repeated = false;
  for (const v of value) {
    if (!Number.isInteger(v) || v < 0 || v >= SEGMENTS) outside.push(describe(v));
    else if (kept.includes(v)) repeated = true;
    else kept.push(v);
  }
  if (kept.length === 0) {
    warn(`${where}: covers no segment within 0-${SEGMENTS - 1}; layer removed.`);
    return null;
  }
  if (outside.length > 0) warn(`${where}: removed segment indexes outside 0-${SEGMENTS - 1}: ${outside.join(', ')}.`);
  if (repeated) warn(`${where}: removed repeated segment indexes.`);
  return kept;
}

function normalizeKeyframes(value: unknown, where: string, refs: Refs, warn: Warn): Keyframe[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) {
    warn(`${where}: keyframes must be a list; ignored ${describe(value)}.`);
    return undefined;
  }
  if (value.length > MAX_KEYFRAMES) warn(`${where}: only the first ${MAX_KEYFRAMES} of ${value.length} keyframes are kept.`);
  const keyframes: Keyframe[] = [];
  value.slice(0, MAX_KEYFRAMES).forEach((raw, i) => {
    const at = `${where}, keyframe ${i + 1}`;
    if (!isRecord(raw)) {
      warn(`${at} (${describe(raw)}) is not a keyframe; removed.`);
      return;
    }
    ignoreUnknownKeys(raw, KEYFRAME_KEYS, at, warn);
    const position = normalizeNumber(raw.at, { min: 0, max: 1 }, `${at}: at`, warn);
    if (position === undefined) {
      warn(`${at} has no position ("at" from 0 to 1); removed.`);
      return;
    }
    const colors = normalizeColors(raw.colors, at, refs, warn, false);
    if (colors.length === 0) {
      warn(`${at} has no usable colors; removed.`);
      return;
    }
    const keyframe: Keyframe = { at: position, colors };
    const brightness = normalizeNumber(raw.brightness, PROGRAM_RANGES.percent, `${at}: brightness`, warn);
    if (brightness !== undefined) keyframe.brightness = brightness;
    if (raw.easing != null) {
      if (EASINGS.has(raw.easing)) keyframe.easing = raw.easing as Keyframe['easing'];
      else warn(`${at}: easing ${describe(raw.easing)} is unknown; using "easeInOut".`);
    }
    keyframes.push(keyframe);
  });
  return keyframes;
}

// ---------------------------------------------------------------------------------------------
// Native programs

function normalizeNative(value: unknown, refs: Refs, warn: Warn): NativeProgram | undefined {
  if (value == null) return undefined;
  if (!isRecord(value)) {
    warn(`Native setting ${describe(value)} is not usable; removed.`);
    return undefined;
  }
  if (value.kind === 'scene') {
    ignoreUnknownKeys(value, SCENE_KEYS, 'Native scene', warn);
    const code = normalizeNumber(value.code, { min: 0, max: 0xffff }, 'Scene code', warn);
    if (code === undefined) {
      warn('The scene has no usable code; removed it.');
      return undefined;
    }
    const scene: Extract<NativeProgram, { kind: 'scene' }> = { kind: 'scene', code: Math.round(code) };
    if (scene.code !== code) warn(`Scene code ${code} rounded to ${scene.code}.`);
    const name = optionalText(value.name, 'Scene name', Infinity, warn);
    if (name !== undefined) scene.name = name;
    return scene;
  }
  if (value.kind === 'music') {
    ignoreUnknownKeys(value, MUSIC_KEYS, 'Native music', warn);
    const music: Extract<NativeProgram, { kind: 'music' }> = {
      kind: 'music',
      mode: normalizeMusicMode(value.mode, warn),
      sensitivity: normalizeSensitivity(value.sensitivity, warn),
    };
    if (value.autoColor != null) {
      if (typeof value.autoColor === 'boolean') music.autoColor = value.autoColor;
      else warn(`Music autoColor ${describe(value.autoColor)} is not true or false; removed.`);
    }
    if (value.color != null) {
      const result = normalizeColor(value.color, refs, 'Music color', warn);
      if ('color' in result) music.color = result.color;
      else warn(`Music color ${result.problem}; removed.`);
    }
    return music;
  }
  warn(`Native kind ${describe(value.kind)} is not "scene" or "music"; removed.`);
  return undefined;
}

function normalizeMusicMode(value: unknown, warn: Warn): number {
  const n = toNumber(value);
  if (n === null) {
    warn(`Music mode ${describe(value)} is not a number; using ${MUSIC_MODE_IDS[0]}.`);
    return MUSIC_MODE_IDS[0];
  }
  const nearest = MUSIC_MODE_IDS.reduce((best, id) => (Math.abs(id - n) < Math.abs(best - n) ? id : best));
  if (nearest !== value) warn(`Music mode ${describe(value)} changed to ${nearest}.`);
  return nearest;
}

function normalizeSensitivity(value: unknown, warn: Warn): number {
  const n = normalizeNumber(value, PROGRAM_RANGES.percent, 'Music sensitivity', warn);
  if (n !== undefined) return n;
  if (value == null) warn(`Music sensitivity missing; using ${DEFAULT_SENSITIVITY}.`);
  return DEFAULT_SENSITIVITY;
}

// ---------------------------------------------------------------------------------------------
// Colors and numbers

type ColorResult = { color: string } | { problem: string };

/**
 * A usable ColorValue (white temperatures clamped to the lamp's range, with a warning) or the
 * reason it is unusable. "$key" must name a color param (refs null: "$key" not allowed).
 */
function normalizeColor(value: unknown, refs: Refs | null, what: string, warn: Warn): ColorResult {
  if (typeof value !== 'string') return { problem: `${describe(value)} is not a color` };
  if (value.startsWith('$')) {
    return refs?.color.has(value.slice(1)) ? { color: value } : { problem: `"${value}" is not a color parameter` };
  }
  const parsed = parseColorValue(value);
  if (!parsed) return { problem: `"${value}" is not a color` };
  if (parsed.kelvin !== null) {
    const kelvin = clamp(parsed.kelvin, H8076_PROFILE.kelvin.min, H8076_PROFILE.kelvin.max);
    if (kelvin !== parsed.kelvin) {
      const fixed = `kelvin:${kelvin}`;
      warn(`${what} "${value}" clamped to "${fixed}" (the lamp does ${H8076_PROFILE.kelvin.min}-${H8076_PROFILE.kelvin.max} K).`);
      return { color: fixed };
    }
  }
  return { color: value };
}

/**
 * Usable colors of a list. For the segments effect (positional) "" stays (black), an unusable
 * color becomes "off" so later colors keep their segment, and the list is cut to the lamp's segments.
 */
function normalizeColors(value: unknown, where: string, refs: Refs, warn: Warn, positional: boolean): string[] {
  if (value == null) return [];
  let list: unknown[];
  if (Array.isArray(value)) list = value;
  else if (typeof value === 'string') {
    warn(`${where}: colors should be a list; using [${describe(value)}].`);
    list = [value];
  } else {
    warn(`${where}: colors must be a list; ignored ${describe(value)}.`);
    return [];
  }
  if (positional && list.length > SEGMENTS) {
    warn(`${where}: only the first ${SEGMENTS} of ${list.length} segment colors fit the lamp.`);
    list = list.slice(0, SEGMENTS);
  }
  const colors: string[] = [];
  for (const c of list) {
    if (positional && c === '') {
      colors.push(c);
      continue;
    }
    const result = normalizeColor(c, refs, `${where}: color`, warn);
    if ('color' in result) colors.push(result.color);
    else if (positional) {
      warn(`${where}: ${result.problem}; using "off".`);
      colors.push('off');
    } else warn(`${where}: ${result.problem}; dropped.`);
  }
  if (colors.length > SEGMENTS) {
    warn(`${where}: only the first ${SEGMENTS} of ${colors.length} colors are kept.`);
    colors.length = SEGMENTS;
  }
  return colors;
}

/** A number field: undefined when absent or unusable (with a warning), otherwise clamped into range. */
function normalizeNumber(value: unknown, range: Range, what: string, warn: Warn): number | undefined {
  if (value == null) return undefined;
  const n = toNumber(value);
  if (n === null) {
    warn(`${what} ${describe(value)} is not a number; using the default.`);
    return undefined;
  }
  if (typeof value !== 'number') warn(`${what} ${describe(value)} changed to the number ${n}.`);
  const clamped = clamp(n, range.min, range.max);
  if (clamped !== n) warn(`${what} ${n} clamped to ${clamped}.`);
  return clamped;
}

/** A NumValue: "$key" must name a number param; numbers are clamped like normalizeNumber. */
function normalizeNumValue(value: unknown, range: Range, what: string, refs: Refs, warn: Warn): NumValue | undefined {
  if (typeof value === 'string' && value.startsWith('$')) {
    if (refs.number.has(value.slice(1))) return value;
    warn(`${what} "${value}" is not a number parameter; using the default.`);
    return undefined;
  }
  return normalizeNumber(value, range, what, warn);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Small helpers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function ignoreUnknownKeys(raw: Record<string, unknown>, known: ReadonlySet<string>, where: string, warn: Warn): void {
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) warn(where ? `${where}: ignored unknown field "${key}".` : `Ignored unknown field "${key}".`);
  }
}

/** Short, safe description of any value for warnings (never throws). */
function describe(value: unknown): string {
  if (typeof value === 'string') return `"${value.length > 40 ? `${value.slice(0, 40)}…` : value}"`;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (value === null) return 'null';
  if (value === undefined) return 'nothing';
  if (Array.isArray(value)) return 'a list';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}
