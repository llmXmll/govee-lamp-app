/**
 * Lamp Lab for the screens: one hook that runs the pure probes (src/lib/govee/lampLab.ts) against the
 * connected lamp over the shared LAN client, keeps the run's progress, the question sheet and the
 * streamed frame as React state, and saves a finished run to the store.
 *
 * Rules (plan Review Focus 5):
 * - One run per app: the active run lives in module scope, and `runAll`/`runOne` refuse while it has
 *   not settled, including the restore window after a Stop or an unmount (two runs would share the
 *   LAN client and the second would read the half-restored look as the lamp's own).
 * - `runAll`/`runOne` are a takeover: they stop a playing program (`lamp.run({ kind: 'stopProgram' })`)
 *   and call `lamp.cancelSequence()` first. Another takeover (a program started from the UI), the
 *   app leaving 'active' or an unmount stops the run.
 * - A null result (Stop, a lamp that stopped answering, a failed latency probe) changes nothing in
 *   the store; a result saves the run and its capabilities, then the lamp state is refreshed.
 * - The run holds the socket open on the way to the background (`holdSuspend`) until its restore
 *   went out, so leaving the app mid-probe does not strand the lamp on a test look.
 * - `frame` is what the lamp shows for the hero: the streamed frame, else the look the probe set.
 * - `ask`/`confirm` reject as soon as the run aborts, so a Stop mid-question clears the sheet.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import vectors from '../../docs/research/test_vectors.json';
import { isLanAvailable } from '@/lib/govee/discoveryApp';
import type { LanTransport } from '@/lib/govee/lan';
import { startLampLab, type LabProgress, type LampLabDeps, type LampLabRun } from '@/lib/govee/lampLab';
import { getLanClient, holdSuspend } from '@/lib/govee/lanShared';
import type { Frame } from '@/lib/govee/types';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';
import type { LampLabProbeId, LampLabResult } from '@/lib/store/types';

import { useConnectionStatus } from './useLamp';

export type LabSheet =
  | { kind: 'question'; text: string; answers: string[]; answer(i: number): void }
  | { kind: 'confirm'; text: string; answer(ok: boolean): void }
  | null;

const IDLE: LabProgress = { probe: null, step: '', done: [], running: false };

/** The app's one Lamp Lab run, until its `result` settles (the restore included). */
let active: LampLabRun | null = null;

/** Golden vectors by name (docs/research/test_vectors.json), decoded from hex once on first use. */
let vectorBytes: Map<string, Uint8Array> | null = null;
function vector(name: string): Uint8Array {
  if (!vectorBytes) {
    vectorBytes = new Map();
    for (const v of vectors as { name: string; hex: string }[]) {
      const out = new Uint8Array(v.hex.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(v.hex.slice(i * 2, i * 2 + 2), 16);
      vectorBytes.set(v.name, out);
    }
  }
  const bytes = vectorBytes.get(name);
  if (!bytes) throw new Error(`unknown test vector: ${name}`);
  return bytes;
}

const abortError = (signal: AbortSignal): unknown => signal.reason ?? new Error('Lamp Lab stopped');

/** `deps.sleep`: setTimeout that rejects the moment the signal aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function useLampLab(): {
  available: boolean;
  progress: LabProgress;
  sheet: LabSheet;
  frame: Frame | null;
  last: LampLabResult | null;
  runAll(): void;
  runOne(id: LampLabProbeId): void;
  stop(): void;
} {
  const status = useConnectionStatus();
  const available = status.kind === 'lan' && status.connected && isLanAvailable();
  const last = useAppStore((s) => s.lampLab);
  const [progress, setProgress] = useState<LabProgress>(IDLE);
  const [sheet, setSheet] = useState<LabSheet>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [look, setLook] = useState<Frame | null>(null);
  const availableRef = useRef(available);
  availableRef.current = available;

  const stop = useCallback(() => {
    active?.stop();
  }, []);

  /**
   * Shows the sheet and resolves with the user's answer; rejects and clears the sheet on abort. The
   * sheet holds the pending resolver, so answering it is the only other way to settle.
   */
  const askOnSheet = useCallback(<T,>(signal: AbortSignal, make: (settle: (value: T) => void) => LabSheet): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError(signal));
        return;
      }
      const onAbort = () => {
        setSheet(null);
        reject(abortError(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      setSheet(
        make((value) => {
          signal.removeEventListener('abort', onAbort);
          setSheet(null);
          resolve(value);
        }),
      );
    });
  }, []);

  const start = useCallback(
    (probes?: LampLabProbeId[]) => {
      if (active || !availableRef.current) return;
      const { connection, capabilities } = useAppStore.getState();
      const ip = connection.ip;
      if (!ip) return;
      // A takeover, like a manual control: stop the player and the sequence, and tell the takeover
      // listeners, all before our run exists (so our own listener does not stop it).
      void lamp.run({ kind: 'stopProgram' });
      lamp.cancelSequence();
      // The probes talk to the lamp directly: it has to be out of the DreamView channel first (an
      // armed lamp may not answer devStatus). The disarm is queued ahead of the first probe. The LAN
      // transport's stream and keep-fresh timer end too, or the last program's frame could be
      // re-sent in the middle of a question.
      const transport = lamp.getTransport();
      void transport?.stopStreaming?.();
      if (transport?.kind === 'lan') (transport as LanTransport).rest();
      const deps: LampLabDeps = {
        client: getLanClient(),
        ip,
        profile: lamp.profile,
        caps: capabilities,
        now: () => Date.now(),
        sleep,
        ask: (q, signal) => askOnSheet<number>(signal, (settle) => ({ kind: 'question', text: q.text, answers: q.answers, answer: settle })),
        confirm: (text, signal) => askOnSheet<boolean>(signal, (settle) => ({ kind: 'confirm', text, answer: settle })),
        onFrame: (f) => setFrame(f),
        onLook: (f) => setLook(f),
        vector,
      };
      const run = startLampLab(deps, probes);
      active = run;
      holdSuspend(run.result);
      setProgress(run.progress());
      const unsubscribe = run.subscribe(setProgress);
      const finish = (result: LampLabResult | null) => {
        unsubscribe();
        if (active === run) active = null;
        setSheet(null);
        setFrame(null);
        setLook(null);
        if (result) {
          useAppStore.getState().setLampLab(result);
          void lamp.refresh();
        }
      };
      run.result.then(finish, () => finish(null));
    },
    [askOnSheet],
  );

  const runAll = useCallback(() => start(), [start]);
  const runOne = useCallback((id: LampLabProbeId) => start([id]), [start]);

  // Another takeover or the app leaving the foreground stops the run; so does unmounting.
  useEffect(() => {
    const unsubscribe = lamp.subscribeTakeover(stop);
    const appState = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state !== 'active') stop();
    });
    return () => {
      unsubscribe();
      appState.remove();
      stop();
    };
  }, [stop]);

  return { available, progress, sheet, frame: frame ?? look, last, runAll, runOne, stop };
}
