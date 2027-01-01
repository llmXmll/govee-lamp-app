/**
 * Light Program DSL.
 *
 * A light program is a small JSON recipe that the app renders into frames (one color per
 * segment) and streams to the lamp. Programs are what the Studio "Effects" editor saves, and what
 * backups and imports carry.
 *
 * Design rules (keep them, saved and imported programs depend on them):
 *  - Non-recursive (no nested layers inside layers), so a program stays a flat JSON recipe.
 *  - Lenient on input: numbers are not range-checked by the schema; `normalizeProgram`
 *    clamps everything into range. A typo in a hand-written program degrades gracefully, not fail.
 *  - Deterministic: the same program + time + params always renders the same frame
 *    (randomness comes from `seed`).
 *
 * Coordinates: segment index 0 is the BOTTOM of the lamp, 6 the TOP (H8076 has 7 segments; the renderer
 * takes the count from the lamp profile, 14 once Lamp Lab confirms it).
 */
import { z } from 'zod';

import { H8076_PROFILE } from '../govee/profile';

/** The schema descriptions read the lamp's numbers from the profile, never literals. */
const { segments: SEGMENTS, kelvin: KELVIN } = H8076_PROFILE;

export const PROGRAM_VERSION = 1;

/** "#RRGGBB" | "#RGB" | "kelvin:2700" | a named color ("red", "warmwhite") | "$paramKey". */
export const ColorValueSchema = z
  .string()
  .describe(
    `A color: "#RRGGBB" hex, "kelvin:2700" for a white temperature (${KELVIN.min}-${KELVIN.max} K, uses the lamp's white LEDs when the whole lamp is one white), a simple name like "red" or "warmwhite", or "$key" to use a color parameter.`,
  );

/** A number or "$paramKey". */
export const NumValueSchema = z
  .union([z.number(), z.string()])
  .describe('A number, or "$key" to read a number parameter.');

export const EFFECT_TYPES = [
  'solid',
  'gradient',
  'rainbow',
  'breathe',
  'colorCycle',
  'wave',
  'chase',
  'meteor',
  'sparkle',
  'fire',
  'strobe',
  'aurora',
  'segments',
  'keyframes',
] as const;

export const EffectTypeSchema = z.enum(EFFECT_TYPES).describe(
  [
    'solid: whole layer one color (colors[0]).',
    'gradient: colors spread bottom->top; speed>0 scrolls it in `direction`.',
    'rainbow: full hue spectrum across the lamp, moving; colors ignored.',
    'breathe: fades brightness in and out; cycles through colors on each breath.',
    'colorCycle: whole layer cross-fades through colors in order.',
    'wave: a smooth sine wave of colors[0] over colors[1] (background) travelling along the lamp.',
    'chase: a block of colors[0] (length from intensity) running along the lamp over colors[1].',
    'meteor: bright head with a fading tail shooting along the lamp.',
    'sparkle: random segments twinkle in palette colors over colors[0] background (intensity = density).',
    'fire: a real flame model from the bottom: blackbody colors (ember red -> orange -> pale yellow) unless colors are given; intensity = liveliness, height = reach, ember = base glow.',
    'strobe: flashes colors[0] on/off (speed = rate). Use sparingly.',
    'aurora: slow drifting blend of palette colors, like northern lights.',
    'segments: static explicit colors, colors[i] = segment i of the layer ("" or "off" = black).',
    'keyframes: explicit timeline in `keyframes`, interpolated over durationMs.',
  ].join(' '),
);

export const EasingSchema = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step']);

export const KeyframeSchema = z.object({
  at: z.number().describe('Position in the loop from 0 (start) to 1 (end).'),
  colors: z
    .array(ColorValueSchema)
    .describe(
      'One color = the whole layer; several colors = spread bottom->top over the layer segments; as many colors as segments = one per segment.',
    ),
  brightness: z.number().optional().describe('Layer brightness at this keyframe, 0-100 (default 100).'),
  easing: EasingSchema.optional().describe('How to move from this keyframe to the next (default easeInOut).'),
});

export const LayerSchema = z.object({
  effect: EffectTypeSchema,
  colors: z.array(ColorValueSchema).describe('Palette for the effect, usually 1-6 colors.'),
  speed: NumValueSchema.optional().describe('0-100, default 50. 0 = frozen. Roughly 50 = one cycle every ~4 s.'),
  intensity: NumValueSchema.optional().describe(
    '0-100, default 50. Meaning depends on effect: sparkle density, chase/meteor length, wave depth, fire liveliness, breathe depth.',
  ),
  direction: z.enum(['up', 'down', 'bounce']).optional().describe('Movement along the lamp; up = bottom to top. Default up.'),
  segments: z
    .array(z.number())
    .optional()
    .describe(`Segment indexes this layer covers (0 = bottom ... ${SEGMENTS - 1} = top). Omit for the whole lamp.`),
  opacity: NumValueSchema.optional().describe('0-100, default 100.'),
  blend: z.enum(['normal', 'add', 'multiply', 'screen', 'max']).optional().describe('How this layer mixes with the layers below it. Default normal.'),
  keyframes: z.array(KeyframeSchema).optional().describe('Required for effect "keyframes"; ignored otherwise.'),
  seed: z.number().optional().describe('Random seed for sparkle/fire/aurora.'),
  height: NumValueSchema.optional().describe('fire only: how far up the lamp the flames reach, 0-100 (default: intensity).'),
  ember: NumValueSchema.optional().describe('fire only: the steady ember glow at the base, 0-100 (default 40).'),
});

export const ParamDefSchema = z.object({
  key: z.string().describe('Identifier, referenced as "$key" from colors and numbers.'),
  label: z.string().describe('Short label shown on the control.'),
  type: z.enum(['color', 'number', 'boolean']),
  default: z.union([z.string(), z.number(), z.boolean()]),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
});

export const NativeProgramSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('scene'),
    code: z.number().describe('Lamp scene code (see the scene catalog in the system prompt).'),
    name: z.string().optional(),
  }),
  z.object({
    kind: z.literal('music'),
    mode: z.number().describe('Music mode id: 1 Energic, 2 Rhythm, 3 Bounce, 4 Hopping, 5 Strike, 6 Vibrate.'),
    sensitivity: z.number().describe('0-100'),
    autoColor: z.boolean().optional(),
    color: ColorValueSchema.optional(),
  }),
]);

/** The part of a program the editor (or an import) writes. */
export const ProgramSpecSchema = z.object({
  name: z.string().describe('Short catchy name, 1-4 words.'),
  emoji: z.string().optional().describe('One emoji that represents the program.'),
  description: z.string().optional().describe('One sentence describing what it looks like.'),
  kind: z
    .enum(['static', 'animated', 'native'])
    .describe('static = sent once; animated = rendered continuously by the app; native = uses a lamp built-in scene or music mode.'),
  layers: z.array(LayerSchema).describe('Bottom layer first. Use [] for native programs.'),
  native: NativeProgramSchema.optional().describe('Only for kind "native".'),
  durationMs: z.number().optional().describe('Loop length in ms for keyframes/colorCycle (default 10000).'),
  loop: z.boolean().optional().describe('Repeat forever (default true). If false the last frame is held.'),
  brightness: NumValueSchema.optional().describe('Overall lamp brightness 1-100 (default: leave as is).'),
  fps: z.number().optional().describe('Requested frame rate; the app caps it to what the connection supports.'),
  params: z.array(ParamDefSchema).optional().describe('Knobs shown to the user, referenced as "$key".'),
  tags: z.array(z.string()).optional(),
});

export const LightProgramSchema = ProgramSpecSchema.extend({
  id: z.string(),
  version: z.number().optional(),
  createdBy: z.enum(['ai', 'user', 'builtin']).optional(),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
});

export type ColorValue = z.infer<typeof ColorValueSchema>;
export type NumValue = z.infer<typeof NumValueSchema>;
export type EffectType = z.infer<typeof EffectTypeSchema>;
export type Easing = z.infer<typeof EasingSchema>;
export type Keyframe = z.infer<typeof KeyframeSchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type ParamDef = z.infer<typeof ParamDefSchema>;
export type NativeProgram = z.infer<typeof NativeProgramSchema>;
export type ProgramSpec = z.infer<typeof ProgramSpecSchema>;
export type LightProgram = z.infer<typeof LightProgramSchema>;

/** Current values of a program's params, keyed by ParamDef.key. */
export type ParamValues = Record<string, string | number | boolean>;
