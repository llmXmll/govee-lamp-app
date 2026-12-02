/**
 * Makes any program-like input safe to render (pure): fills defaults, clamps numbers, drops
 * unknown effects / unparseable colors, and reports the changes as warnings. Never throws.
 *
 * A valid program passes through unchanged (LightProgram metadata such as id and createdBy is
 * kept), and normalizing a normalized program changes nothing. Limits come from the lamp profile
 * (segment indexes 0-6, 2200-6500 K, music modes 1-6); a colour list is a palette the renderer spreads
 * over however many segments the lamp has (7, or 14 after Lamp Lab), so its cap is a size bound.
 *
 * The output stays small whatever comes in: lists are cut before they are read, text fields have
 * a length limit, a warning quotes at most 40 characters of a value, each field gets at most one
 * warning, and after 20 warnings one more line counts the rest.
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
const KELVIN = H8076_PROFILE.kelvin;
const KELVIN_RANGE = `the lamp does ${KELVIN.min}-${KELVIN.max} K`;
const MUSIC_MODE_IDS = H8076_PROFILE.musicModes.map((m) => m.id);
const MAX_LAYERS = 8;
const MAX_KEYFRAMES = 32;
/** Palette entries per colour list: beyond the lamp's largest segment count (14) more change nothing. */
const MAX_COLORS = 16;
const MAX_PARAMS = 12;
const MAX_NAME = 60;
const MAX_DESCRIPTION = 300;
const MAX_SCENE_NAME = 60;
/** UTF-16 units: room for one emoji, even a ZWJ family or a skin-toned couple. */
const MAX_EMOJI_UNITS = 16;
/** Zero-width joiner: glues emoji into one (👨 + ZWJ + 👩 + ...). */
const ZWJ = 0x200d;
const MAX_TAGS = 10;
const MAX_TAG = 24;
const MAX_WARNINGS = 20;
/** A warning names at most this many values, and quotes at most QUOTE characters of each. */
const MAX_LISTED = 3;
const QUOTE = 40;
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
  'height',
  'ember',
]);
const KEYFRAME_KEYS = new Set(['at', 'colors', 'brightness', 'easing']);
const PARAM_KEYS = new Set(['key', 'label', 'type', 'default', 'min', 'max', 'step']);
const SCENE_KEYS = new Set(['kind', 'code', 'name']);
const MUSIC_KEYS = new Set(['kind', 'mode', 'sensitivity', 'autoColor', 'color']);

/**
 * Any input -> a program renderFrame can draw, plus plain-English warnings: one per changed field,
 * each change reported once, at most 20 and then "…and N more changes.". Never throws.
 */
export function normalizeProgram(input: unknown): { program: ProgramSpec; warnings: string[] } {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const warn: Warn = (message) => {
    if (seen.has(message)) return;
    seen.add(message);
    if (warnings.length < MAX_WARNINGS) warnings.push(message);
  };
  const done = (program: ProgramSpec) => {
    const more = seen.size - warnings.length;
    if (more > 0) warnings.push(`…and ${more} more ${more === 1 ? 'change' : 'changes'}.`);
    return { program, warnings };
  };
  try {
    if (!isRecord(input)) {
      warn(`Expected a light program but got ${describe(input)}; using plain warm white.`);
      return done(defaultProgram());
    }
    return done(normalizeSpec(input, warn));
  } catch {
    // The warnings so far were about a program that is no longer used.
    return { program: defaultProgram(), warnings: ['Could not read the program; using plain warm white.'] };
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
  const emoji = normalizeEmoji(input.emoji, warn);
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

/** Text of at most `max` characters (code points), or undefined when absent or not text. */
function optionalText(value: unknown, what: string, max: number, warn: Warn): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') {
    warn(`${what} ${describe(value)} is not text; removed.`);
    return undefined;
  }
  const short = cut(value, max);
  if (short === null) return value;
  warn(`${what} shortened to ${max} characters.`);
  return short;
}

/** At most 16 UTF-16 units; a longer text keeps its first emoji (ZWJ sequences, flags and skin tones stay whole). */
function normalizeEmoji(value: unknown, warn: Warn): string | undefined {
  const text = optionalText(value, 'Emoji', Infinity, warn);
  if (text === undefined || text.length <= MAX_EMOJI_UNITS) return text;
  const emoji = firstEmoji(text);
  warn(`Emoji ${describe(text)} is too long; kept ${describe(emoji)}.`);
  return emoji;
}

/**
 * The first emoji of a text: its first code point plus what joins it (variation selectors, skin
 * tones, keycaps, flag tags, combining marks, a zero-width joiner U+200D with the part after it,
 * a flag's second letter), at most MAX_EMOJI_UNITS units. Hermes has no Intl.Segmenter for this.
 */
function firstEmoji(text: string): string {
  const points = Array.from(text.slice(0, MAX_EMOJI_UNITS + 1));
  let emoji = points[0] ?? '';
  const flag = isRegionalIndicator(emoji.codePointAt(0) ?? 0);
  for (let i = 1; i < points.length; i++) {
    const code = points[i].codePointAt(0) ?? 0;
    let part = points[i];
    if (code === ZWJ && i + 1 < points.length) {
      i++;
      part += points[i];
    } else if (!joinsPrevious(code) && !(flag && i === 1 && isRegionalIndicator(code))) break;
    if (emoji.length + part.length > MAX_EMOJI_UNITS) break;
    emoji += part;
  }
  return emoji;
}

function joinsPrevious(code: number): boolean {
  return (
    (code >= 0xfe00 && code <= 0xfe0f) || // variation selectors (text / emoji style)
    (code >= 0x1f3fb && code <= 0x1f3ff) || // skin tones
    code === 0x20e3 || // keycap
    (code >= 0xe0020 && code <= 0xe007f) || // tags (flags of England, Scotland, Wales)
    (code >= 0x0300 && code <= 0x036f) // combining marks
  );
}

function isRegionalIndicator(code: number): boolean {
  return code >= 0x1f1e6 && code <= 0x1f1ff;
}

/** At most 10 tags of at most 24 characters, text only; one warning for everything changed. */
function normalizeTags(value: unknown, warn: Warn): string[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) {
    warn('Tags must be a list of words; removed.');
    return undefined;
  }
  const tags: string[] = [];
  let notText = 0;
  let extra = 0;
  let shortened = 0;
  for (const tag of value) {
    if (typeof tag !== 'string') notText++;
    else if (tags.length === MAX_TAGS) extra++;
    else {
      const short = cut(tag, MAX_TAG);
      if (short !== null) shortened++;
      tags.push(short ?? tag);
    }
  }
  const notes: string[] = [];
  if (notText > 0) notes.push(`removed ${notText} that ${notText === 1 ? 'is' : 'are'} not text`);
  if (extra > 0) notes.push(`kept the first ${MAX_TAGS} of ${MAX_TAGS + extra}`);
  if (shortened > 0) notes.push(`shortened ${shortened} to ${MAX_TAG} characters`);
  if (notes.length > 0) warn(`Tags: ${notes.join('; ')}.`);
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
  if (value.length > MAX_PARAMS) warn(`Only the first ${MAX_PARAMS} of ${value.length} params are kept.`);
  const out: ParamDef[] = [];
  value.slice(0, MAX_PARAMS).forEach((raw, i) => {
    const def = normalizeParam(raw, i, warn);
    if (!def) return;
    if (out.some((p) => p.key === def.key)) warn(`Param ${describe(def.key)} is defined twice; kept the first.`);
    else out.push(def);
  });
  return out;
}

function normalizeParam(raw: unknown, index: number, warn: Warn): ParamDef | null {
  if (!isRecord(raw)) {
    warn(`Param ${index + 1} (${describe(raw)}) is not a parameter; removed.`);
    return null;
  }
  const written = typeof raw.key === 'string' ? raw.key : '';
  const key = written.replace(/^\$+/, '');
  if (key === '') {
    warn(`Param ${index + 1} has no key; removed.`);
    return null;
  }
  if (key !== written) warn(`Param ${describe(written)}: keys are written without "$"; using ${describe(key)}.`);
  const where = `Param ${describe(key)}`;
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
    warn(`${where}: missing label; using ${describe(key)}.`);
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
    const result = normalizeColor(value, null);
    if (!('color' in result)) {
      warn(`${where}: default ${result.value} is ${result.reason}; using "${FALLBACK_COLOR}".`);
      return FALLBACK_COLOR;
    }
    if (result.clampedFrom !== undefined) warn(`${where}: default ${clampedText(result.clampedFrom, result.color)}.`);
    return result.color;
  }
  const lo = range.min ?? -Infinity;
  const hi = range.max ?? Infinity;
  const n = toNumber(value);
  if (n === null) {
    const fallback = clamp(0, lo, hi);
    warn(`${where}: default ${describe(value)} is not a number; using ${fallback}.`);
    return fallback;
  }
  const clamped = clamp(n, lo, hi);
  if (typeof value !== 'number') warn(`${where}: default ${describe(value)} changed to ${clamped}.`);
  else if (clamped !== n) warn(`${where}: default ${n} moved into its range (${clamped}).`);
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

  // The segments effect puts colors[j] on segments[j]: a removed index takes its color with it.
  const positional = effect === 'segments';
  const segments = normalizeSegments(raw.segments, where, positional, warn);
  if (segments === null) return null;

  let keyframes = normalizeKeyframes(raw.keyframes, where, refs, warn);
  if (effect === 'keyframes' && !keyframes?.length) {
    effect = 'colorCycle';
    keyframes = undefined;
    warn(`${where}: effect "keyframes" has no usable keyframes; using "colorCycle".`);
  }

  const { colors, notes } = normalizeColors(raw.colors, refs, positional, positional ? segments?.removed : undefined);
  if (colors.length === 0 && effectNeedsColors(effect)) {
    colors.push(FALLBACK_COLOR);
    notes.push(`no usable color for "${effect}"; using warm white`);
  }
  if (notes.length > 0) warn(`${where}: colors: ${notes.join('; ')}.`);

  const layer: Layer = { effect, colors };
  for (const field of ['speed', 'intensity', 'opacity', 'height', 'ember'] as const) {
    const v = normalizeNumValue(raw[field], PROGRAM_RANGES.percent, `${where}: ${field}`, refs, warn);
    if (v !== undefined) layer[field] = v;
  }
  if (raw.direction != null) {
    if (DIRECTIONS.has(raw.direction)) layer.direction = raw.direction as Layer['direction'];
    else warn(`${where}: direction ${describe(raw.direction)} is unknown; using "up".`);
  }
  if (segments) layer.segments = segments.kept;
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

/**
 * The usable indexes in their order, and the list positions removed (outside the lamp, not whole
 * numbers, or repeats: the first one stays). undefined = the whole lamp; null = no usable index,
 * so the layer is removed.
 */
function normalizeSegments(
  value: unknown,
  where: string,
  positional: boolean,
  warn: Warn,
): { kept: number[]; removed: Set<number> } | undefined | null {
  if (value == null) return undefined;
  if (!Array.isArray(value)) {
    warn(`${where}: segments must be a list of indexes; using the whole lamp.`);
    return undefined;
  }
  const kept: number[] = [];
  const removed = new Set<number>();
  const unusable = new Set<string>();
  for (let i = 0; i < value.length; i++) {
    const v: unknown = value[i];
    if (isSegmentIndex(v) && !kept.includes(v)) kept.push(v);
    else {
      removed.add(i);
      unusable.add(describe(v));
    }
  }
  if (kept.length === 0) {
    warn(`${where}: covers no segment within 0-${SEGMENTS - 1}; layer removed.`);
    return null;
  }
  if (removed.size > 0) {
    const what = `segment indexes ${listValues([...unusable])} (outside 0-${SEGMENTS - 1} or repeated)`;
    warn(`${where}: removed ${what}${positional ? ' and their colors' : ''}.`);
  }
  return { kept, removed };
}

function isSegmentIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < SEGMENTS;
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
    const position = normalizeNumber(raw.at, { min: 0, max: 1 }, `${at}: at`, warn, 'removed the keyframe');
    if (position === undefined) {
      if (raw.at == null) warn(`${at} has no position ("at" from 0 to 1); removed.`);
      return;
    }
    const { colors, notes } = normalizeColors(raw.colors, refs, false);
    if (colors.length === 0) {
      const why = notes.length > 0 ? `: colors: ${notes.join('; ')}; removed the keyframe.` : ' has no colors; removed.';
      warn(`${at}${why}`);
      return;
    }
    if (notes.length > 0) warn(`${at}: colors: ${notes.join('; ')}.`);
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
    const n = toNumber(value.code);
    if (n === null) {
      warn(
        value.code == null
          ? 'The scene has no code; removed it.'
          : `Scene code ${describe(value.code)} is not a number; removed the scene.`,
      );
      return undefined;
    }
    const scene: Extract<NativeProgram, { kind: 'scene' }> = { kind: 'scene', code: Math.round(clamp(n, 0, 0xffff)) };
    if (scene.code !== value.code) warn(`Scene code ${describe(value.code)} changed to ${scene.code}.`);
    const name = optionalText(value.name, 'Scene name', MAX_SCENE_NAME, warn);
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
      const result = normalizeColor(value.color, refs);
      if (!('color' in result)) warn(`Music color ${result.value} is ${result.reason}; removed.`);
      else {
        if (result.clampedFrom !== undefined) warn(`Music color ${clampedText(result.clampedFrom, result.color)}.`);
        music.color = result.color;
      }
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

/** A usable color (clampedFrom: the white it was moved from), or a described unusable value and why. */
type ColorResult = { color: string; clampedFrom?: string } | { value: string; reason: string };

/**
 * One color value. White temperatures outside the lamp's range are clamped into it. "$key" must
 * name a color param (refs null: no "$key" allowed).
 */
function normalizeColor(value: unknown, refs: Refs | null): ColorResult {
  if (typeof value !== 'string') return { value: describe(value), reason: 'not a color' };
  if (value.startsWith('$')) {
    return refs?.color.has(value.slice(1)) ? { color: value } : { value: describe(value), reason: 'not a color parameter' };
  }
  const parsed = parseColorValue(value);
  if (!parsed) return { value: describe(value), reason: 'not a color' };
  if (parsed.kelvin !== null) {
    const kelvin = clamp(parsed.kelvin, KELVIN.min, KELVIN.max);
    if (kelvin !== parsed.kelvin) return { color: `kelvin:${kelvin}`, clampedFrom: value };
  }
  return { color: value };
}

function clampedText(from: string, to: string): string {
  return `${describe(from)} clamped to "${to}" (${KELVIN_RANGE})`;
}

/**
 * The usable colors of a list, read up to MAX_COLORS entries, and notes on what changed (the
 * caller makes them one warning). For the segments effect (positional) "" stays (black), an
 * unusable color becomes "off" so later colors keep their segment, and `skip` removes the colors
 * of removed segment indexes.
 */
function normalizeColors(
  value: unknown,
  refs: Refs,
  positional: boolean,
  skip?: ReadonlySet<number>,
): { colors: string[]; notes: string[] } {
  const colors: string[] = [];
  const notes: string[] = [];
  if (value == null) return { colors, notes };
  let list: unknown[];
  if (Array.isArray(value)) list = value;
  else if (typeof value === 'string') {
    notes.push(`should be a list; read as [${describe(value)}]`);
    list = [value];
  } else {
    notes.push(`must be a list; ignored ${describe(value)}`);
    return { colors, notes };
  }
  if (skip && skip.size > 0) list = list.filter((_, i) => !skip.has(i));
  if (list.length > MAX_COLORS) {
    notes.push(`only the first ${MAX_COLORS} of ${list.length} are kept`);
    list = list.slice(0, MAX_COLORS);
  }
  const unusable = new Set<string>();
  const clamped = new Set<string>();
  for (const c of list) {
    if (positional && c === '') {
      colors.push(c);
      continue;
    }
    const result = normalizeColor(c, refs);
    if ('color' in result) {
      colors.push(result.color);
      if (result.clampedFrom !== undefined) clamped.add(`${describe(result.clampedFrom)} to "${result.color}"`);
    } else {
      unusable.add(`${result.value} (${result.reason})`);
      if (positional) colors.push('off');
    }
  }
  if (unusable.size > 0) notes.push(`${positional ? 'used "off" for' : 'dropped'} ${listValues([...unusable])}`);
  if (clamped.size > 0) notes.push(`clamped ${listValues([...clamped])} (${KELVIN_RANGE})`);
  return { colors, notes };
}

/**
 * A number field: undefined when absent or unusable (with a warning that ends in `unusable`),
 * otherwise clamped into range. A numeric string or an out-of-range number gets one warning.
 */
function normalizeNumber(
  value: unknown,
  range: Range,
  what: string,
  warn: Warn,
  unusable = 'using the default',
): number | undefined {
  if (value == null) return undefined;
  const n = toNumber(value);
  if (n === null) {
    warn(`${what} ${describe(value)} is not a number; ${unusable}.`);
    return undefined;
  }
  const clamped = clamp(n, range.min, range.max);
  if (typeof value !== 'number') warn(`${what} ${describe(value)} changed to ${clamped}.`);
  else if (clamped !== n) warn(`${what} ${n} clamped to ${clamped}.`);
  return clamped;
}

/** A NumValue: "$key" must name a number param; numbers are clamped like normalizeNumber. */
function normalizeNumValue(value: unknown, range: Range, what: string, refs: Refs, warn: Warn): NumValue | undefined {
  if (typeof value === 'string' && value.startsWith('$')) {
    if (refs.number.has(value.slice(1))) return value;
    warn(`${what} ${describe(value)} is not a number parameter; using the default.`);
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

/** One warning per object, naming its unknown fields. */
function ignoreUnknownKeys(raw: Record<string, unknown>, known: ReadonlySet<string>, where: string, warn: Warn): void {
  const unknown = Object.keys(raw).filter((key) => !known.has(key));
  if (unknown.length === 0) return;
  const fields = `unknown ${unknown.length === 1 ? 'field' : 'fields'} ${listValues(unknown.map(describe))}`;
  warn(where ? `${where}: ignored ${fields}.` : `Ignored ${fields}.`);
}

/** "a", "a and b", "a, b and c", or "a, b, c and 4 more". */
function listValues(items: string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length <= MAX_LISTED) return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  return `${items.slice(0, MAX_LISTED).join(', ')} and ${items.length - MAX_LISTED} more`;
}

/** Short, safe description of any value for warnings: at most 40 characters of it are quoted (never throws). */
function describe(value: unknown): string {
  if (typeof value === 'string') return `"${clip(value)}"`;
  if (typeof value === 'bigint') return clip(String(value));
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  if (value === undefined) return 'nothing';
  if (Array.isArray(value)) return 'a list';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

/** The text, or its first QUOTE characters and "…". */
function clip(text: string): string {
  const short = cut(text, QUOTE);
  return short === null ? text : `${short}…`;
}

/**
 * The first `max` characters of a text, or null when it is not longer than that. Characters are
 * code points, so an emoji is never cut in half; a huge text is sliced before it is split.
 */
function cut(text: string, max: number): string | null {
  if (text.length <= max) return null;
  const chars = Array.from(text.length > 2 * max ? text.slice(0, 2 * max + 1) : text);
  return chars.length > max ? chars.slice(0, max).join('') : null;
}
