/**
 * Custom control panels.
 *
 * A panel is a screen of controls described as data. The AI creates panels when the user
 * asks for things like "make me a movie-night remote" or "a panel with 3 sliders for my
 * sunrise effect"; the app renders them with src/components/panels/PanelRenderer.tsx.
 * This is how the app "grows new screens" without shipping new code.
 *
 * Non-recursive on purpose (sections -> widgets -> actions) for Claude structured outputs.
 */
import { z } from 'zod';

import { ActionSchema } from '../lamp/actions';

export const WidgetSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('button'),
    label: z.string(),
    emoji: z.string().optional(),
    color: z.string().optional().describe('Accent color "#RRGGBB" for the button.'),
    action: ActionSchema,
  }),
  z.object({
    type: z.literal('toggle'),
    label: z.string(),
    onAction: ActionSchema,
    offAction: ActionSchema,
  }),
  z.object({
    type: z.literal('slider'),
    label: z.string(),
    target: z
      .enum(['brightness', 'white', 'programParam'])
      .describe('brightness = lamp brightness 1-100; white = color temperature in K; programParam = a number param of a program.'),
    programId: z.string().optional().describe('Required for target programParam.'),
    paramKey: z.string().optional().describe('Required for target programParam.'),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().optional(),
  }),
  z.object({
    type: z.literal('colorPicker'),
    label: z.string(),
    target: z.enum(['lamp', 'programParam']).describe('lamp = set the whole lamp color; programParam = a color param of a program.'),
    programId: z.string().optional(),
    paramKey: z.string().optional(),
  }),
  z.object({
    type: z.literal('palette'),
    label: z.string(),
    colors: z.array(z.string()).describe('Tapping a swatch sets the whole lamp to that color.'),
  }),
  z.object({
    type: z.literal('segmentPainter'),
    label: z.string(),
  }),
  z.object({
    type: z.literal('program'),
    label: z.string(),
    emoji: z.string().optional(),
    programId: z.string(),
  }),
  z.object({
    type: z.literal('scene'),
    label: z.string(),
    emoji: z.string().optional(),
    code: z.number(),
  }),
  z.object({
    type: z.literal('note'),
    text: z.string(),
  }),
]);

export const PanelSectionSchema = z.object({
  title: z.string().optional(),
  widgets: z.array(WidgetSchema),
});

export const PanelSpecSchema = z.object({
  name: z.string(),
  emoji: z.string().optional(),
  description: z.string().optional(),
  accent: z.string().optional().describe('Theme accent color "#RRGGBB".'),
  sections: z.array(PanelSectionSchema),
});

export const PanelSchema = PanelSpecSchema.extend({
  id: z.string(),
  createdBy: z.enum(['ai', 'user', 'builtin']).optional(),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
});

export type Widget = z.infer<typeof WidgetSchema>;
export type PanelSection = z.infer<typeof PanelSectionSchema>;
export type PanelSpec = z.infer<typeof PanelSpecSchema>;
export type Panel = z.infer<typeof PanelSchema>;
