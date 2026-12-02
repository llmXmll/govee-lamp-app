/**
 * Pure helpers for the Lamp Lab screen (src/app/lab.tsx): the words on the hero pill and the footer,
 * each probe row's state from the live run and the saved result, and the lab's 7-colour frame spread
 * over the lamp's own segment count. No React, no React Native.
 */
import { BLACK, type RGB } from '@/lib/color';
import { LAB_COPY, type LabProgress } from '@/lib/govee/lampLab';
import type { LampLabProbeId, LampLabResult, LampLabStatus } from '@/lib/store/types';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const startOfDay = (ms: number) => new Date(new Date(ms).setHours(0, 0, 0, 0)).getTime();

/** "just now", "2 min ago", "3 hours ago", "yesterday", "3 days ago", then the date ("23 Oct", "28 Oct 2025"). */
export function relativeTime(then: number, now: number): string {
  const diff = now - then;
  if (diff < MINUTE_MS) return 'just now';
  const minutes = Math.floor(diff / MINUTE_MS);
  if (minutes < 60) return `${minutes} min ago`;
  const days = Math.round((startOfDay(now) - startOfDay(then)) / DAY_MS);
  if (days <= 0) {
    const hours = Math.floor(diff / HOUR_MS);
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  const date = new Date(then);
  const day = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === new Date(now).getFullYear() ? day : `${day} ${date.getFullYear()}`;
}

export type ProbeRowStatus = LampLabStatus | 'wait' | 'running';

/**
 * One row's dot, result text and note: the probe running now shows its live step; a probe done in this
 * run shows this run's summary; otherwise the saved run's; otherwise it waits with nothing.
 */
export function probeRowState(
  id: LampLabProbeId,
  progress: LabProgress,
  last: LampLabResult | null,
): { status: ProbeRowStatus; result: string | null; note: string | null } {
  if (progress.running && progress.probe === id) return { status: 'running', result: progress.step || null, note: null };
  const done = progress.done.find((p) => p.id === id) ?? last?.probes.find((p) => p.id === id);
  if (!done) return { status: 'wait', result: null, note: null };
  // A row that needs a look says why, in the probe's own words; a clean row stays one line.
  const note = (done.status === 'warn' || done.status === 'fail') && done.detail ? done.detail : null;
  return { status: done.status, result: done.summary, note };
}

export type HeroPill = { text: string; tone: 'running' | 'done' | 'idle' };

/** The glass pill over the hero: "Probing · frame rate ceiling", "Last run · 2 min ago" or "Ready". */
export function heroPill(progress: LabProgress, last: LampLabResult | null, now: number): HeroPill {
  if (progress.running) return { text: progress.probe ? `Probing · ${LAB_COPY.rows[progress.probe].title.toLowerCase()}` : 'Probing', tone: 'running' };
  if (last) return { text: `Last run · ${relativeTime(last.finishedAt, now)}`, tone: 'done' };
  return { text: 'Ready', tone: 'idle' };
}

/** The lab frame (7 colours, bottom first) on a lamp of `count` segments: each segment takes its source block's colour. */
export function spreadColors(colors: RGB[], count: number): RGB[] {
  const n = Math.max(0, Math.floor(count));
  if (colors.length === 0) return Array.from({ length: n }, () => BLACK);
  return Array.from({ length: n }, (_, i) => colors[Math.min(colors.length - 1, Math.floor((i * colors.length) / n))]);
}
