/**
 * Lamp actions: the small, serialisable "do this to the lamp" commands used by
 * favorites, custom panels, the AI assistant and sequences.
 *
 * Executed by `runAction` in src/lib/lamp/service.ts.
 * Non-recursive on purpose (a sequence contains only primitive actions) so the schema works
 * with Claude structured outputs.
 */
import { z } from 'zod';

import { H8076_PROFILE } from '../govee/profile';

/** The schema descriptions read the lamp's numbers from the profile, never literals. */
const { segments: SEGMENTS, kelvin: KELVIN } = H8076_PROFILE;

const hex = z.string().describe('"#RRGGBB" color (or a simple name like "red").');

export const ParamValueSchema = z.object({
  key: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
});

export const PrimitiveActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('power'), on: z.boolean() }),
  z.object({ kind: z.literal('brightness'), value: z.number().describe('1-100') }),
  z.object({ kind: z.literal('color'), color: hex }),
  z.object({ kind: z.literal('white'), kelvin: z.number().describe(`${KELVIN.min} (warm) - ${KELVIN.max} (cool)`) }),
  z.object({
    kind: z.literal('segments'),
    colors: z
      .array(z.string())
      .describe(`Up to ${SEGMENTS} entries, index 0 = bottom segment. "#RRGGBB" to set, "" to leave unchanged, "off" for black.`),
  }),
  z.object({
    kind: z.literal('segmentBrightness'),
    segments: z.array(z.number()).describe(`Segment indexes 0-${SEGMENTS - 1} (0 = bottom).`),
    value: z.number().describe('0-100'),
  }),
  z.object({ kind: z.literal('scene'), code: z.number(), name: z.string().optional() }),
  z.object({
    kind: z.literal('music'),
    mode: z.number().describe('1 Energic, 2 Rhythm, 3 Bounce, 4 Hopping, 5 Strike, 6 Vibrate'),
    sensitivity: z.number().describe('0-100'),
    autoColor: z.boolean().optional(),
    color: hex.optional(),
  }),
  z.object({ kind: z.literal('gradient'), on: z.boolean() }),
  z.object({
    kind: z.literal('runProgram'),
    programId: z.string(),
    params: z.array(ParamValueSchema).optional(),
  }),
  z.object({ kind: z.literal('stopProgram') }),
  z.object({ kind: z.literal('wait'), ms: z.number().describe('Pause inside a sequence, in ms.') }),
]);

export const SequenceActionSchema = z.object({
  kind: z.literal('sequence'),
  steps: z.array(PrimitiveActionSchema).describe('Run in order. Use {"kind":"wait"} steps for pauses.'),
  repeat: z.number().optional().describe('How many times to run the steps (default 1).'),
});

export const ActionSchema = z.union([PrimitiveActionSchema, SequenceActionSchema]);

export type ParamValue = z.infer<typeof ParamValueSchema>;
export type PrimitiveAction = z.infer<typeof PrimitiveActionSchema>;
export type SequenceAction = z.infer<typeof SequenceActionSchema>;
export type Action = z.infer<typeof ActionSchema>;

/** A saved one-tap action ("Movie time", "Reading light"). */
export const FavoriteSchema = z.object({
  id: z.string(),
  name: z.string(),
  emoji: z.string().optional(),
  action: ActionSchema,
  createdAt: z.number().optional(),
});
export type Favorite = z.infer<typeof FavoriteSchema>;

/** Human-readable one-line summary, used in chat chips and history. */
export function describeAction(a: Action): string {
  switch (a.kind) {
    case 'power':
      return a.on ? 'Turn on' : 'Turn off';
    case 'brightness':
      return `Brightness ${Math.round(a.value)}%`;
    case 'color':
      return `Color ${a.color}`;
    case 'white':
      return `White ${Math.round(a.kelvin)}K`;
    case 'segments':
      return `Paint ${a.colors.filter((c) => c !== '').length} segments`;
    case 'segmentBrightness':
      return `Dim ${a.segments.length} segments to ${Math.round(a.value)}%`;
    case 'scene':
      return `Scene ${a.name ?? '#' + a.code}`;
    case 'music':
      return `Music mode ${a.mode}`;
    case 'gradient':
      return a.on ? 'Gradient on' : 'Gradient off';
    case 'runProgram':
      return `Run program`;
    case 'stopProgram':
      return 'Stop program';
    case 'wait':
      return `Wait ${a.ms} ms`;
    case 'sequence':
      return `Sequence of ${a.steps.length} steps`;
  }
}
