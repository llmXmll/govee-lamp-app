/**
 * The app's player: the singleton wired to the real lamp service, store, renderer,
 * expo-keep-awake and AppState. The rules and `createPlayer(deps)` live in playerCore.ts (no
 * React Native there, so the Mac hub can reuse them); this module re-exports them so app code
 * keeps importing from here. Importing this module registers `player` as the lamp service's
 * ProgramRunner.
 */
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AppState } from 'react-native';

import { lamp, registerProgramRunner } from '../lamp/service';
import { useAppStore } from '../store/store';
import { BUILTIN_PROGRAMS } from './builtins';
import { monotonicNow } from './flash';
import { defaultParamValues } from './normalize';
import { createPlayer, createProgramRunner, findProgram as findProgramIn, type Player } from './playerCore';
import type { LightProgram } from './program';
import { renderFrame } from './render';

export {
  createPlayer,
  createProgramRunner,
  IDLE_PLAYER_STATE,
  monotonicNow,
  type Player,
  type PlayerDeps,
  type PlayerState,
} from './playerCore';

/** expo-keep-awake tag held while an animation plays. */
const KEEP_AWAKE_TAG = 'lamp-player';

/** A user program (store) or a built-in, by id. */
export function findProgram(id: string): LightProgram | undefined {
  return findProgramIn(id, [...useAppStore.getState().programs, ...BUILTIN_PROGRAMS]);
}

export const player: Player = createPlayer({
  lamp,
  getMaxFps: () => useAppStore.getState().settings.engine.rateHz,
  onMaxFpsChange: (fn) =>
    useAppStore.subscribe((s, previous) => {
      if (s.settings.engine.rateHz !== previous.settings.engine.rateHz) fn();
    }),
  getEngine: () => useAppStore.getState().settings.engine,
  render: renderFrame,
  defaults: defaultParamValues,
  now: monotonicNow,
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  keepAwake: (on) => {
    const done = on ? activateKeepAwakeAsync(KEEP_AWAKE_TAG) : deactivateKeepAwake(KEEP_AWAKE_TAG);
    done.catch(() => {}); // e.g. web without the Wake Lock API: the screen may sleep, nothing else to do
  },
  onBackground: watchAppBackground,
});

/**
 * Calls `fn` when the app goes to the background (AppState 'background'). 'inactive' (Control
 * Center, Notification Center, a system alert, the app switcher) is not the background: a program
 * keeps playing through it. Returns unsubscribe.
 */
export function watchAppBackground(fn: () => void): () => void {
  const subscription = AppState.addEventListener('change', (s) => {
    if (s === 'background') fn();
  });
  return () => subscription.remove();
}

registerProgramRunner(createProgramRunner(player, findProgram, lamp));
