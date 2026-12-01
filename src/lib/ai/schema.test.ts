import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import { AssistantTurnSchema, type AssistantAction } from './schema';

const ACTIONS: AssistantAction[] = [
  { type: 'applyNow', label: 'Warm light', action: { kind: 'white', kelvin: 2700 } },
  {
    type: 'saveProgram',
    program: {
      name: 'Embers',
      kind: 'animated',
      layers: [{ effect: 'fire', colors: ['#ff4500'] }],
    },
    runNow: true,
  },
  {
    type: 'savePanel',
    panel: { name: 'Remote', sections: [{ widgets: [{ type: 'note', text: 'hi' }] }] },
    openNow: false,
  },
  { type: 'saveFavorite', name: 'Reading', action: { kind: 'brightness', value: 60 } },
  { type: 'fileIdea', title: 'Pulse to music', details: 'React to the microphone.' },
  { type: 'deleteItem', itemType: 'panel', id: 'p1' },
];

describe('AssistantTurnSchema', () => {
  it('parses a turn with one action of each type', () => {
    const turn = { reply: 'Done', actions: ACTIONS, suggestions: ['Dimmer'] };
    expect(AssistantTurnSchema.safeParse(turn).success).toBe(true);
  });

  it('rejects an unknown action type', () => {
    expect(AssistantTurnSchema.safeParse({ reply: 'x', actions: [{ type: 'hack' }] }).success).toBe(false);
  });

  describe('structured-output JSON schema', () => {
    type JsonNode = Record<string, unknown>;
    const schema = betaZodOutputFormat(AssistantTurnSchema).schema as JsonNode;
    const json = JSON.stringify(schema);
    const defs = (schema.$defs ?? {}) as Record<string, JsonNode>;

    const refsOf = (node: unknown): string[] => {
      if (Array.isArray(node)) return node.flatMap(refsOf);
      if (node && typeof node === 'object') {
        return Object.entries(node).flatMap(([k, v]) => (k === '$ref' ? [String(v)] : refsOf(v)));
      }
      return [];
    };

    it('avoids constructs structured outputs reject', () => {
      expect(json).not.toMatch(/"oneOf"|"minimum"|"maximum"|"minLength"|"maxLength"|"pattern"/);
      expect(json.length).toBeLessThan(60_000);
    });

    it('uses only local $defs references that all resolve', () => {
      const refs = refsOf(schema);
      expect(refs.length).toBeGreaterThan(0);
      for (const ref of refs) {
        expect(ref).toMatch(/^#\/\$defs\//);
        expect(defs[ref.replace('#/$defs/', '')]).toBeDefined();
      }
    });

    it('has no recursive definitions', () => {
      const visit = (name: string, stack: string[]): void => {
        expect(stack).not.toContain(name);
        for (const ref of refsOf(defs[name])) visit(ref.replace('#/$defs/', ''), [...stack, name]);
      };
      for (const name of Object.keys(defs)) visit(name, []);
    });
  });
});
