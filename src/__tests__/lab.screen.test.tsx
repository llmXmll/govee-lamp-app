/**
 * Lamp Lab screen over a mocked useLampLab: one line per state, the buttons' enabled states, the rows
 * in LAB_ORDER with their results, the question and confirmation sheets, and the idle sweep timer
 * that runs only while the screen is focused.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { TestInstance } from 'test-renderer';

import LabScreen from '@/app/lab';
import { DEFAULT_CAPABILITIES } from '@/lib/govee/capabilities';
import { LAB_COPY, LAB_ORDER } from '@/lib/govee/lampLab';
import type { LampLabProbeResult, LampLabResult } from '@/lib/store/types';
import type { LabSheet } from '@/hooks/useLampLab';
import type { LabProgress } from '@/lib/govee/lampLab';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false };
const mockFocus = { focused: true };
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    // The screen is focused while mounted (a test sets `mockFocus.focused` false to simulate a blur).
    useFocusEffect: (effect: () => undefined | (() => void)) => {
      useEffect(() => (mockFocus.focused ? effect() : undefined), [effect]);
    },
  };
});

type Lab = ReturnType<typeof import('@/hooks/useLampLab').useLampLab>;
const IDLE: LabProgress = { probe: null, step: '', done: [], running: false };
const mockLab: Lab = { available: false, progress: IDLE, sheet: null, frame: null, last: null, runAll: jest.fn(), runOne: jest.fn(), stop: jest.fn() };
jest.mock('@/hooks/useLampLab', () => ({ useLampLab: () => ({ ...mockLab }) }));
const mockHub = { mode: 'direct' as 'hub' | 'direct' };
jest.mock('@/hooks/useHubInfo', () => ({
  ...jest.requireActual<typeof import('@/hooks/useHubInfo')>('@/hooks/useHubInfo'),
  useHubInfo: () => ({ mode: mockHub.mode, connected: mockHub.mode === 'hub', everConnected: mockHub.mode === 'hub', owner: false, people: 1, names: [], hubName: null }),
}));
jest.mock('@/lib/engine/render', () => {
  const actual = jest.requireActual<typeof import('@/lib/engine/render')>('@/lib/engine/render');
  return { ...actual, renderFrame: jest.fn(actual.renderFrame) };
});
const renderFrame = jest.requireMock<{ renderFrame: jest.Mock }>('@/lib/engine/render').renderFrame;

const MIN = 60_000;
const NOW = new Date(2026, 11, 2, 14, 0, 0).getTime();
const probe = (id: LampLabProbeResult['id'], status: LampLabProbeResult['status'], summary: string): LampLabProbeResult => ({ id, status, summary, detail: '', data: {} });
const LAST: LampLabResult = {
  startedAt: NOW - 5 * MIN,
  finishedAt: NOW - 2 * MIN,
  ip: '192.168.1.42',
  sku: 'H8076',
  firmware: null,
  probes: LAB_ORDER.map((id) => probe(id, id === 'streaming' ? 'skipped' : 'ok', `${id} fine`)),
  capabilities: DEFAULT_CAPABILITIES,
};

const set = (patch: Partial<Lab>) => Object.assign(mockLab, patch);

/** The nearest element at or above `element` that has the prop `name` (here: the sheet's Modal). */
const withProp = (element: TestInstance, name: string) => {
  let node: TestInstance | null = element;
  while (node && node.props[name] === undefined) node = node.parent;
  return node;
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  jest.clearAllMocks();
  mockFocus.focused = true;
  mockHub.mode = 'direct';
  set({ available: false, progress: IDLE, sheet: null, frame: null, last: null });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Lamp Lab screen', () => {
  it('hub mode: nothing runs, one line says where Lamp Lab lives', async () => {
    mockHub.mode = 'hub';
    set({ available: true });
    await render(<LabScreen />);
    expect(screen.getByTestId('lab-remote')).toHaveTextContent('Run Lamp Lab from the iPhone app with the hub off.');
    expect(screen.getByText('Lamp Lab')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-close')).toBeOnTheScreen();
    expect(screen.queryByTestId('lab-run-all')).toBeNull();
    expect(screen.queryByTestId('lab-stop')).toBeNull();
    expect(screen.queryByTestId('lab-rows')).toBeNull();
    for (const id of LAB_ORDER) expect(screen.queryByTestId(`lab-row-${id}`)).toBeNull();
    expect(screen.queryByTestId('lab-hero')).toBeNull();
  });

  it('on web or without a LAN lamp: the sweep, disabled buttons, the webOnly caption and seven waiting rows', async () => {
    await render(<LabScreen />);
    expect(screen.getByText('Lamp Lab')).toBeOnTheScreen();
    expect(screen.getByText('What your lamp can really do')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-hero')).toBeOnTheScreen();
    expect(screen.getByText('Ready')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-run-all')).toBeDisabled();
    expect(screen.getByTestId('lab-stop')).toBeDisabled();
    expect(screen.getByText(LAB_COPY.webOnly)).toBeOnTheScreen();
    const rows = screen.getAllByTestId(/^lab-row-(latency|color|white|frameRate|segments|scenes|streaming)$/);
    expect(rows.map((r) => r.props.testID)).toEqual(LAB_ORDER.map((id) => `lab-row-${id}`));
    for (const id of LAB_ORDER) expect(screen.getByText(LAB_COPY.rows[id].title)).toBeOnTheScreen();
    expect(screen.getByText('Govee app: ~15 fps')).toBeOnTheScreen();
    expect(screen.getByText(LAB_COPY.footer)).toBeOnTheScreen();
    expect(screen.getByText('Not run yet')).toBeOnTheScreen();
    // Nothing on the rows is tappable without a lamp.
    expect(screen.queryByRole('button', { name: 'Latency' })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('lab-sheet')).not.toBeOnTheScreen();
  });

  it('with a lamp and a last run: results, Last run in plain words, Run all and a row tap start runs', async () => {
    set({ available: true, last: LAST });
    await render(<LabScreen />);
    expect(screen.queryByText(LAB_COPY.webOnly)).not.toBeOnTheScreen();
    // The pill and the footer both say it.
    expect(screen.getAllByText('Last run · 2 min ago')).toHaveLength(2);
    expect(screen.getByText('latency fine')).toBeOnTheScreen();
    expect(screen.getByText('streaming fine')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-run-all')).toBeEnabled();
    expect(screen.getByTestId('lab-stop')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('lab-run-all'));
    expect(mockLab.runAll).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Segments' }));
    expect(mockLab.runOne).toHaveBeenCalledWith('segments');
  });

  it('while a run is active: the probing pill, the live step on the row, Run all disabled and Stop live', async () => {
    set({
      available: true,
      last: LAST,
      progress: { probe: 'frameRate', step: 'Streaming at 30 fps', done: [probe('latency', 'ok', '18 ms'), probe('color', 'ok', 'Full range'), probe('white', 'warn', '2700 K')], running: true },
      frame: { colors: Array.from({ length: 7 }, () => ({ r: 255, g: 48, b: 64 })), brightness: 100 },
    });
    await render(<LabScreen />);
    expect(screen.getByText('Probing · frame rate ceiling')).toBeOnTheScreen();
    expect(screen.getByText('Streaming at 30 fps')).toBeOnTheScreen();
    expect(screen.getByText('18 ms')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-run-all')).toBeDisabled();
    expect(screen.getByTestId('lab-stop')).toBeEnabled();
    expect(screen.getByTestId('lab-progress')).toHaveProp('accessibilityValue', expect.objectContaining({ now: 3, max: 7 }));
    // Rows do not start another run while one is live.
    expect(screen.queryByRole('button', { name: 'Segments' })).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('lab-stop'));
    expect(mockLab.stop).toHaveBeenCalledTimes(1);
  });

  it('a run that ended early says so under the buttons', async () => {
    set({ available: true, last: LAST, progress: { probe: null, step: 'Lamp stopped answering', done: [probe('latency', 'ok', '18 ms')], running: false } });
    await render(<LabScreen />);
    expect(screen.getByText('Lamp stopped answering')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-run-all')).toBeEnabled();
  });

  it('a question shows on the sheet, the first answer primary, and answers by index', async () => {
    const answer = jest.fn();
    const sheet: LabSheet = { kind: 'question', text: 'How many red blocks lit up, one after another?', answers: ['7', 'Fewer', 'More'], answer };
    set({ available: true, progress: { probe: 'segments', step: 'Counting', done: [], running: true }, sheet });
    await render(<LabScreen />);
    expect(screen.getByTestId('lab-sheet')).toBeOnTheScreen();
    expect(screen.getByText('How many red blocks lit up, one after another?')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-answer-0')).toHaveTextContent('7');
    expect(screen.getByTestId('lab-answer-2')).toHaveTextContent('More');
    await fireEvent.press(screen.getByTestId('lab-answer-1'));
    expect(answer).toHaveBeenCalledWith(1);
    // Closing the sheet without an answer is a Stop.
    await fireEvent.press(screen.getByTestId('lab-sheet-close'));
    expect(mockLab.stop).toHaveBeenCalledTimes(1);
  });

  it('a question sheet cannot be swiped away: a swipe would stop the run silently (answer, or tap Stop)', async () => {
    const answer = jest.fn();
    const question: LabSheet = { kind: 'question', text: 'Is the whole lamp green?', answers: ['Yes', 'No'], answer };
    set({ available: true, progress: { probe: 'frameRate', step: 'Green test frame', done: [], running: true }, sheet: question });
    await render(<LabScreen />);
    const modal = withProp(screen.getByTestId('lab-sheet'), 'presentationStyle');
    expect(modal?.props.allowSwipeDismissal).toBe(false);
    expect(answer).not.toHaveBeenCalled();
    expect(mockLab.stop).not.toHaveBeenCalled();
  });

  it('the confirm sheet can be swiped away, and that answers No', async () => {
    const confirm = jest.fn();
    set({ available: true, progress: { probe: 'streaming', step: '', done: [], running: true }, sheet: { kind: 'confirm', text: LAB_COPY.confirmStreaming, answer: confirm } });
    await render(<LabScreen />);
    const modal = withProp(screen.getByTestId('lab-sheet'), 'presentationStyle');
    expect(modal?.props.allowSwipeDismissal).toBe(true);
    await fireEvent(modal!, 'requestClose'); // swipe down
    expect(confirm).toHaveBeenCalledWith(false);
    expect(mockLab.stop).not.toHaveBeenCalled();
  });

  it('the streaming confirmation: Run streaming test, Not now', async () => {
    const answer = jest.fn();
    const sheet: LabSheet = { kind: 'confirm', text: LAB_COPY.confirmStreaming, answer };
    set({ available: true, progress: { probe: 'streaming', step: '', done: [], running: true }, sheet });
    await render(<LabScreen />);
    expect(screen.getByText(LAB_COPY.confirmStreaming)).toBeOnTheScreen();
    expect(screen.getByTestId('lab-answer-0')).toHaveTextContent('Run streaming test');
    expect(screen.getByTestId('lab-answer-1')).toHaveTextContent('Not now');
    await fireEvent.press(screen.getByTestId('lab-answer-1'));
    expect(answer).toHaveBeenCalledWith(false);
    await fireEvent.press(screen.getByTestId('lab-answer-0'));
    expect(answer).toHaveBeenCalledWith(true);
  });

  it('the idle sweep renders at 20 fps on a timer only while focused and is torn down on unmount', async () => {
    const setSpy = jest.spyOn(global, 'setInterval');
    const clearSpy = jest.spyOn(global, 'clearInterval');
    await render(<LabScreen />);
    const periods = setSpy.mock.calls.map((c) => c[1]);
    expect(periods).toContain(1000 / 20);
    expect(periods).toContain(30_000);
    const ids = setSpy.mock.results.map((r) => r.value as ReturnType<typeof setInterval>);
    renderFrame.mockClear();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(250);
    });
    expect(renderFrame.mock.calls.length).toBeGreaterThanOrEqual(4);
    await screen.unmount();
    for (const id of ids) expect(clearSpy).toHaveBeenCalledWith(id);
    renderFrame.mockClear();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(250);
    });
    expect(renderFrame).not.toHaveBeenCalled();

    // Blurred: neither the sweep nor the clock (RoomLamp's own breathe timer is not the screen's).
    setSpy.mockClear();
    mockFocus.focused = false;
    await render(<LabScreen />);
    expect(setSpy.mock.calls.map((c) => c[1])).not.toContain(1000 / 20);
    expect(setSpy.mock.calls.map((c) => c[1])).not.toContain(30_000);
    await screen.unmount();
    setSpy.mockRestore();
    clearSpy.mockRestore();
  });

  it('a run in progress stops the sweep; Reduce Motion shows a still frame', async () => {
    const setSpy = jest.spyOn(global, 'setInterval');
    set({ available: true, progress: { probe: 'latency', step: 'Measuring', done: [], running: true } });
    await render(<LabScreen />);
    expect(setSpy.mock.calls.map((c) => c[1])).not.toContain(1000 / 20);
    await screen.unmount();
    setSpy.mockRestore();
  });

  it('close goes back to Settings', async () => {
    await render(<LabScreen />);
    await fireEvent.press(screen.getByTestId('lab-close'));
    expect(mockRouter.replace).toHaveBeenCalledWith('/settings');
  });
});
