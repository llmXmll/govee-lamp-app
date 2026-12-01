/**
 * What the built-in AI returns for every chat message (Claude structured output).
 *
 * One API call per user message: Claude answers with a short reply plus a list of actions;
 * the app validates and executes them (src/lib/ai/executor.ts). There is no model-driven
 * tool loop, which keeps it fast, cheap and predictable on a phone.
 */
import { z } from 'zod';

import { ProgramSpecSchema } from '../engine/program';
import { ActionSchema } from '../lamp/actions';
import { PanelSpecSchema } from '../panels/panel';

export const AssistantActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('applyNow'),
    label: z.string().describe('2-5 word label for the chip shown in chat.'),
    action: ActionSchema,
  }),
  z.object({
    type: z.literal('saveProgram'),
    program: ProgramSpecSchema,
    runNow: z.boolean().describe('Start it on the lamp right away (usually true).'),
    replacesProgramId: z.string().optional().describe('Set when editing an existing program; its id from the app state.'),
  }),
  z.object({
    type: z.literal('savePanel'),
    panel: PanelSpecSchema,
    openNow: z.boolean(),
    replacesPanelId: z.string().optional(),
  }),
  z.object({
    type: z.literal('saveFavorite'),
    name: z.string(),
    emoji: z.string().optional(),
    action: ActionSchema,
  }),
  z.object({
    type: z.literal('fileIdea'),
    title: z.string().describe('Feature request title, for ideas that need new app code.'),
    details: z.string().describe('What the user wants, specific enough for a developer to build it.'),
  }),
  z.object({
    type: z.literal('deleteItem'),
    itemType: z.enum(['program', 'panel', 'favorite']),
    id: z.string(),
  }),
]);

export const AssistantTurnSchema = z.object({
  reply: z.string().describe('Short, friendly reply shown in chat: 1-3 sentences, no markdown tables.'),
  actions: z.array(AssistantActionSchema).describe('Things to do in the app. Empty when just answering a question.'),
  suggestions: z.array(z.string()).optional().describe('Up to 3 short follow-up ideas shown as tappable chips.'),
});

export type AssistantAction = z.infer<typeof AssistantActionSchema>;
export type AssistantTurn = z.infer<typeof AssistantTurnSchema>;
