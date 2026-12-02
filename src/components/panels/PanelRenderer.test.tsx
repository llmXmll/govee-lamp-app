import { fireEvent, render, screen } from '@testing-library/react-native';

import type { RGB } from '@/lib/color';
import type { LightProgram } from '@/lib/engine/program';
import type { PanelSpec, Widget } from '@/lib/panels/panel';

import { PanelRenderer, type PanelDeps } from './PanelRenderer';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));

const program: LightProgram = {
  id: 'prog-1',
  name: 'Sunset Drift',
  kind: 'animated',
  layers: [{ effect: 'solid', colors: ['$tint'] }],
  params: [
    { key: 'speed', label: 'Speed', type: 'number', default: 2, min: 0, max: 10, step: 1 },
    { key: 'tint', label: 'Tint', type: 'color', default: '#ff0000' },
  ],
};

const increment = { nativeEvent: { actionName: 'increment' } };
const activate = { nativeEvent: { actionName: 'activate' } };

function makeDeps() {
  const deps = {
    lamp: {
      run: jest.fn(async () => undefined),
      setBrightness: jest.fn(async (_percent: number) => undefined),
      setWhite: jest.fn(async (_kelvin: number) => undefined),
      setColor: jest.fn(async () => undefined),
      setSegments: jest.fn(async (_colors: (RGB | null)[]) => undefined),
      playScene: jest.fn(async () => undefined),
    },
    player: {
      play: jest.fn(async () => undefined),
      setParam: jest.fn(),
      getState: jest.fn(() => ({ programId: null, program: null, playing: false, params: {}, startedAt: null, fps: 0 })),
    },
    findProgram: jest.fn((id: string) => (id === program.id ? program : undefined)),
  };
  return deps as typeof deps & PanelDeps;
}

const panel = (widgets: PanelSpec['sections'][number]['widgets'], title?: string): PanelSpec => ({
  name: 'Movie Night',
  emoji: '🎬',
  sections: [{ title, widgets }],
});

describe('PanelRenderer', () => {
  it('button press runs its action', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'button', label: 'Dim', action: { kind: 'brightness', value: 20 } }])} deps={deps} />);
    await fireEvent.press(screen.getByTestId('panel-w-0-0'));
    expect(deps.lamp.run).toHaveBeenCalledWith({ kind: 'brightness', value: 20 });
  });

  it('toggle runs onAction when switched on and offAction when switched off', async () => {
    const deps = makeDeps();
    const widget = { type: 'toggle' as const, label: 'Lamp', onAction: { kind: 'power' as const, on: true }, offAction: { kind: 'power' as const, on: false } };
    await render(<PanelRenderer panel={panel([widget])} deps={deps} />);
    const toggle = screen.getByRole('switch', { name: 'Lamp' });
    await fireEvent(toggle, 'valueChange', true);
    expect(deps.lamp.run).toHaveBeenLastCalledWith({ kind: 'power', on: true });
    await fireEvent(toggle, 'valueChange', false);
    expect(deps.lamp.run).toHaveBeenLastCalledWith({ kind: 'power', on: false });
  });

  it('brightness slider sets the brightness', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'slider', label: 'Brightness', target: 'brightness' }])} deps={deps} />);
    await fireEvent(screen.getByTestId('panel-w-0-0'), 'accessibilityAction', increment);
    expect(deps.lamp.setBrightness).toHaveBeenCalledWith(expect.any(Number));
  });

  it('white slider sets the colour temperature', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'slider', label: 'Warmth', target: 'white' }])} deps={deps} />);
    await fireEvent(screen.getByTestId('panel-w-0-0'), 'accessibilityAction', increment);
    expect(deps.lamp.setWhite).toHaveBeenCalledWith(expect.any(Number));
    const kelvin = deps.lamp.setWhite.mock.calls[0]![0];
    expect(kelvin).toBeGreaterThanOrEqual(2000);
    expect(kelvin).toBeLessThanOrEqual(9000);
  });

  it('programParam slider sets the program param', async () => {
    const deps = makeDeps();
    const widget = { type: 'slider' as const, label: 'Speed', target: 'programParam' as const, programId: program.id, paramKey: 'speed' };
    await render(<PanelRenderer panel={panel([widget])} deps={deps} />);
    await fireEvent(screen.getByTestId('panel-w-0-0'), 'accessibilityAction', increment);
    expect(deps.player.setParam).toHaveBeenCalledWith('speed', 3);
    expect(deps.lamp.setBrightness).not.toHaveBeenCalled();
  });

  it('palette tap sets the lamp colour', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'palette', label: 'Moods', colors: ['#ff0000', '#00ff00'] }])} deps={deps} />);
    await fireEvent.press(screen.getByTestId('panel-w-0-0-#00ff00'));
    expect(deps.lamp.setColor).toHaveBeenCalledWith({ r: 0, g: 255, b: 0 });
  });

  it('program widget plays the program', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'program', label: 'Sunset', programId: program.id }])} deps={deps} />);
    await fireEvent.press(screen.getByTestId('panel-w-0-0'));
    expect(deps.player.play).toHaveBeenCalledWith(program);
  });

  it('scene widget plays the scene', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'scene', label: 'Sunrise', code: 7 }])} deps={deps} />);
    await fireEvent.press(screen.getByTestId('panel-w-0-0'));
    expect(deps.lamp.playScene).toHaveBeenCalledWith({ code: 7, name: 'Sunrise' });
  });

  it('an unknown program is disabled and says so', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'program', label: 'Gone', programId: 'prog-missing' }])} deps={deps} />);
    expect(screen.getByText('Not available')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('panel-w-0-0'));
    expect(deps.player.play).not.toHaveBeenCalled();
  });

  it('a button whose action names a missing program is disabled and says so', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'button', label: 'Campfire', action: { kind: 'runProgram', programId: 'builtin-campfire' } }])} deps={deps} />);
    expect(screen.getByText('Not available')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('panel-w-0-0'));
    expect(deps.lamp.run).not.toHaveBeenCalled();
  });

  it('a sequence button with a missing step is disabled; one with every program present runs', async () => {
    const deps = makeDeps();
    const missing: Widget = { type: 'button', label: 'Evening', action: { kind: 'sequence', steps: [{ kind: 'color', color: '#ff0000' }, { kind: 'runProgram', programId: 'builtin-campfire' }] } };
    const fine: Widget = { type: 'button', label: 'Night', action: { kind: 'sequence', steps: [{ kind: 'runProgram', programId: program.id }] } };
    await render(<PanelRenderer panel={panel([missing, fine])} deps={deps} />);
    expect(screen.getAllByText('Not available')).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('panel-w-0-0'));
    expect(deps.lamp.run).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('panel-w-0-1'));
    expect(deps.lamp.run).toHaveBeenCalledWith(fine.action);
  });

  it('renders notes and section titles, never the panel emoji', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'note', text: 'Lights low, popcorn ready.' }], 'Before the film')} deps={deps} />);
    expect(screen.getByText('Lights low, popcorn ready.')).toBeOnTheScreen();
    expect(screen.getByText('Before the film')).toBeOnTheScreen();
    expect(screen.queryByText('🎬')).not.toBeOnTheScreen();
  });

  it('widget testIDs follow panel-w-<section>-<widget>', async () => {
    const deps = makeDeps();
    const spec: PanelSpec = {
      name: 'Two',
      sections: [
        { widgets: [{ type: 'note', text: 'a' }] },
        { widgets: [{ type: 'note', text: 'b' }, { type: 'button', label: 'Off', action: { kind: 'power', on: false } }] },
      ],
    };
    await render(<PanelRenderer panel={spec} deps={deps} />);
    expect(screen.getByTestId('panel-w-1-1')).toBeOnTheScreen();
    expect(screen.getByTestId('panel-w-0-0')).toBeOnTheScreen();
  });

  it('colorPicker for the lamp sets the lamp colour', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'colorPicker', label: 'Tint', target: 'lamp' }])} deps={deps} />);
    await fireEvent(screen.getByTestId('panel-w-0-0'), 'accessibilityAction', increment);
    expect(deps.lamp.setColor).toHaveBeenCalledWith({ r: expect.any(Number), g: expect.any(Number), b: expect.any(Number) });
    expect(deps.player.setParam).not.toHaveBeenCalled();
  });

  it('colorPicker for a program param sets the param to a hex colour', async () => {
    const deps = makeDeps();
    const widget = { type: 'colorPicker' as const, label: 'Tint', target: 'programParam' as const, programId: program.id, paramKey: 'tint' };
    await render(<PanelRenderer panel={panel([widget])} deps={deps} />);
    await fireEvent(screen.getByTestId('panel-w-0-0'), 'accessibilityAction', increment);
    expect(deps.player.setParam).toHaveBeenCalledWith('tint', expect.stringMatching(/^#[0-9a-f]{6}$/));
    expect(deps.lamp.setColor).not.toHaveBeenCalled();
  });

  it('segmentPainter paints the lamp segments', async () => {
    const deps = makeDeps();
    await render(<PanelRenderer panel={panel([{ type: 'segmentPainter', label: 'Paint' }])} deps={deps} segments={15} />);
    await fireEvent(screen.getByTestId('panel-w-0-0-seg-3'), 'accessibilityAction', activate);
    expect(deps.lamp.setSegments).toHaveBeenCalledTimes(1);
    const next = deps.lamp.setSegments.mock.calls[0]![0];
    expect(next).toHaveLength(15);
    expect(next[3]).toEqual({ r: expect.any(Number), g: expect.any(Number), b: expect.any(Number) });
  });

  it('a malformed widget does not crash the panel', async () => {
    const deps = makeDeps();
    const bogus = { type: 'bogus', label: 'What' } as unknown as Widget;
    await render(<PanelRenderer panel={panel([bogus, { type: 'note', text: 'still here' }])} deps={deps} />);
    expect(screen.getByText('still here')).toBeOnTheScreen();
    expect(screen.getByTestId('panel-w-0-0')).toBeOnTheScreen();
    expect(screen.getByText('Unsupported control')).toBeOnTheScreen();
  });
});
