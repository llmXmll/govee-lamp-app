import { PanelSpecSchema, type PanelSpec } from './panel';

const power = { kind: 'power', on: true } as const;

const FULL_PANEL: PanelSpec = {
  name: 'Movie night',
  emoji: '🎬',
  accent: '#ff0000',
  sections: [
    {
      title: 'Everything',
      widgets: [
        { type: 'button', label: 'On', action: power },
        { type: 'toggle', label: 'Power', onAction: power, offAction: { kind: 'power', on: false } },
        { type: 'slider', label: 'Brightness', target: 'brightness', min: 1, max: 100 },
        { type: 'colorPicker', label: 'Color', target: 'lamp' },
        { type: 'palette', label: 'Palette', colors: ['#ff0000', '#00ff00'] },
        { type: 'segmentPainter', label: 'Paint' },
        { type: 'program', label: 'Aurora', programId: 'p1' },
        { type: 'scene', label: 'Sunset', code: 3 },
        { type: 'note', text: 'Enjoy' },
      ],
    },
  ],
};

describe('PanelSpecSchema', () => {
  it('parses a panel using every widget type', () => {
    expect(PanelSpecSchema.safeParse(FULL_PANEL).success).toBe(true);
  });

  it('rejects an unknown widget type', () => {
    const bad = { name: 'Bad', sections: [{ widgets: [{ type: 'hologram', label: 'x' }] }] };
    expect(PanelSpecSchema.safeParse(bad).success).toBe(false);
  });
});
