import { LAB_ORDER } from '@/lib/govee/lampLab';
import type { LampLabProbeResult, LampLabResult } from '@/lib/store/types';
import { DEFAULT_CAPABILITIES } from '@/lib/govee/capabilities';

import { heroPill, probeRowState, relativeTime, spreadColors } from './labLogic';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 2026-12-02 14:00 local. */
const NOW = new Date(2026, 11, 2, 14, 0, 0).getTime();

const probe = (id: LampLabProbeResult['id'], status: LampLabProbeResult['status'], summary: string): LampLabProbeResult => ({ id, status, summary, detail: '', data: {} });
const last: LampLabResult = {
  startedAt: NOW - 5 * MIN,
  finishedAt: NOW - 2 * MIN,
  ip: '192.168.1.42',
  sku: 'H8076',
  firmware: null,
  probes: [probe('latency', 'ok', '18 ms round trip'), probe('frameRate', 'warn', '30 fps'), probe('streaming', 'skipped', 'Not tested')],
  capabilities: DEFAULT_CAPABILITIES,
};

describe('relativeTime', () => {
  it('speaks in plain words', () => {
    expect(relativeTime(NOW - 10_000, NOW)).toBe('just now');
    expect(relativeTime(NOW + 10_000, NOW)).toBe('just now');
    expect(relativeTime(NOW - MIN, NOW)).toBe('1 min ago');
    expect(relativeTime(NOW - 2 * MIN, NOW)).toBe('2 min ago');
    expect(relativeTime(NOW - HOUR, NOW)).toBe('1 hour ago');
    expect(relativeTime(NOW - 3 * HOUR, NOW)).toBe('3 hours ago');
    expect(relativeTime(NOW - DAY, NOW)).toBe('yesterday');
    expect(relativeTime(NOW - 20 * HOUR, NOW)).toBe('yesterday');
    expect(relativeTime(NOW - 3 * DAY, NOW)).toBe('3 days ago');
    expect(relativeTime(NOW - 40 * DAY, NOW)).toBe('23 Oct');
    expect(relativeTime(NOW - 400 * DAY, NOW)).toBe('28 Oct 2025');
  });
});

describe('probeRowState', () => {
  const idle = { probe: null, step: '', done: [], running: false };

  it('waits with no result before any run', () => {
    expect(probeRowState('latency', idle, null)).toMatchObject({ status: 'wait', result: null });
  });

  it('shows the last run when idle', () => {
    expect(probeRowState('latency', idle, last)).toMatchObject({ status: 'ok', result: '18 ms round trip' });
    expect(probeRowState('streaming', idle, last)).toMatchObject({ status: 'skipped', result: 'Not tested' });
    expect(probeRowState('color', idle, last)).toMatchObject({ status: 'wait', result: null });
  });

  it('the running probe shows the live step; a probe done this run beats the last run', () => {
    const live = { probe: 'frameRate' as const, step: 'Streaming at 30 fps', done: [probe('latency', 'fail', 'No answer')], running: true };
    expect(probeRowState('frameRate', live, last)).toMatchObject({ status: 'running', result: 'Streaming at 30 fps' });
    expect(probeRowState('latency', live, last)).toMatchObject({ status: 'fail', result: 'No answer' });
    // Not reached yet: the previous result stays until this run replaces it.
    expect(probeRowState('streaming', live, last)).toMatchObject({ status: 'skipped', result: 'Not tested' });
  });

  it('a warn or fail row carries the probe\'s reason as its note; a clean row has none', () => {
    const why = 'The phone sent 9 of 50 frames late.';
    const done = [{ ...probe('frameRate', 'warn', 'Phone was late at 10 fps'), detail: why }, { ...probe('latency', 'ok', '20 ms'), detail: '5 of 5 answered' }, { ...probe('scenes', 'fail', 'Ran out of time'), detail: 'No time left.' }];
    const ended = { probe: null, step: '', done, running: false };
    expect(probeRowState('frameRate', ended, null).note).toBe(why);
    expect(probeRowState('scenes', ended, null).note).toBe('No time left.');
    expect(probeRowState('latency', ended, null).note).toBeNull();
    expect(probeRowState('color', ended, null).note).toBeNull();
  });

  it('after a run that ended early, done probes show and the rest fall back', () => {
    const ended = { probe: null, step: 'Lamp stopped answering', done: [probe('latency', 'ok', '20 ms')], running: false };
    expect(probeRowState('latency', ended, last)).toMatchObject({ status: 'ok', result: '20 ms' });
    expect(probeRowState('frameRate', ended, last)).toMatchObject({ status: 'warn', result: '30 fps' });
  });
});

describe('heroPill', () => {
  it('one line per state', () => {
    expect(heroPill({ probe: null, step: '', done: [], running: false }, null, NOW)).toEqual({ text: 'Ready', tone: 'idle' });
    expect(heroPill({ probe: null, step: '', done: [], running: false }, last, NOW)).toEqual({ text: 'Last run · 2 min ago', tone: 'done' });
    expect(heroPill({ probe: 'frameRate', step: 'x', done: [], running: true }, last, NOW)).toEqual({ text: 'Probing · frame rate ceiling', tone: 'running' });
    expect(heroPill({ probe: null, step: '', done: [], running: true }, last, NOW)).toEqual({ text: 'Probing', tone: 'running' });
  });
});

describe('spreadColors', () => {
  it('maps the lab frame (7 colours) onto the lamp segment count', () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ r: i, g: 0, b: 0 }));
    expect(spreadColors(seven, 7)).toEqual(seven);
    const fourteen = spreadColors(seven, 14);
    expect(fourteen).toHaveLength(14);
    expect(fourteen[0]).toEqual(seven[0]);
    expect(fourteen[1]).toEqual(seven[0]);
    expect(fourteen[13]).toEqual(seven[6]);
    expect(spreadColors(seven, 15)).toHaveLength(15);
    expect(spreadColors([], 7)).toHaveLength(7);
  });

  it('LAB_ORDER has the seven probes the screen lists', () => {
    expect(LAB_ORDER).toHaveLength(7);
  });
});
