/**
 * The app's `lamp` and `player` singletons as switches: every member forwards to the backend in use,
 * the local one (direct mode: the iPhone talks to the lamp) or a remote one over the Mac hub
 * (remoteLamp.ts, remotePlayer.ts). Screens and hooks keep importing the same objects; `use()` swaps
 * the backend at runtime. Listeners survive a switch: they move to the new backend and get its
 * current state (and status, and profile when it differs) once right away.
 *
 * The lamp's setTransport, setStatus and setProfile always go to the local backend, which
 * connection.ts and register.ts keep driving: they never reach a remote backend, and while a remote
 * backend is in use setTransport is ignored, so the hidden local backend's transport stays as it is
 * (switching to the hub stops and disconnects it first, see hub/mode.ts).
 *
 * Pure: no React Native imports.
 */
import type { Player, PlayerState } from '../engine/playerCore';
import type { LampProfile, LampState } from '../govee/types';
import type { ConnectionStatus, LampService } from '../lamp/service';

export type SwitchableLamp = LampService & {
  use(backend: LampService): void;
  /** True while a backend other than the local one is in use. */
  isRemote(): boolean;
};

export type SwitchablePlayer = Player & { use(backend: Player): void };

type Listener<A extends unknown[]> = (...args: A) => void;

/** One listener set over whichever backend is attached; attach() moves the single inner subscription. */
function relay<B, A extends unknown[]>(subscribe: (backend: B, fn: Listener<A>) => () => void) {
  const listeners = new Set<Listener<A>>();
  let off: (() => void) | null = null;
  const fire: Listener<A> = (...args) => {
    for (const fn of [...listeners]) fn(...args);
  };
  return {
    fire,
    attach(backend: B) {
      off?.();
      off = subscribe(backend, fire);
    },
    add(fn: Listener<A>): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export function createSwitchableLamp(local: LampService): SwitchableLamp {
  let current = local;
  const state = relay<LampService, [LampState]>((b, fn) => b.subscribe(fn));
  const status = relay<LampService, [ConnectionStatus]>((b, fn) => b.subscribeStatus(fn));
  const takeover = relay<LampService, []>((b, fn) => b.subscribeTakeover(fn));
  const profile = relay<LampService, [LampProfile]>((b, fn) => b.subscribeProfile(fn));
  const relays = [state, status, takeover, profile];
  relays.forEach((r) => r.attach(local));

  return {
    get profile() {
      return current.profile;
    },
    get flashLimiter() {
      return current.flashLimiter;
    },
    setProfile: (p) => local.setProfile(p),
    getLook: () => current.getLook(),
    admitFrame: (frame) => current.admitFrame(frame),
    getState: () => current.getState(),
    subscribe: state.add,
    getStatus: () => current.getStatus(),
    subscribeStatus: status.add,
    getTransport: () => current.getTransport(),
    setTransport: (t, detail) => (current === local ? local.setTransport(t, detail) : Promise.resolve()),
    setStatus: (patch) => local.setStatus(patch),
    power: (on) => current.power(on),
    setBrightness: (percent) => current.setBrightness(percent),
    setColor: (rgb) => current.setColor(rgb),
    setWhite: (kelvin) => current.setWhite(kelvin),
    setSegments: (colors) => current.setSegments(colors),
    setSegmentBrightness: (segments, percent) => current.setSegmentBrightness(segments, percent),
    playScene: (scene) => current.playScene(scene),
    setMusic: (options) => current.setMusic(options),
    setGradient: (on) => current.setGradient(on),
    playNative: (start) => current.playNative(start),
    cancelNative: () => current.cancelNative(),
    sendFrame: (frame) => current.sendFrame(frame),
    run: (action) => current.run(action),
    refresh: () => current.refresh(),
    cancelSequence: () => current.cancelSequence(),
    subscribeTakeover: takeover.add,
    subscribeProfile: profile.add,
    use(backend) {
      if (backend === current) return;
      const before = current.profile;
      current = backend;
      relays.forEach((r) => r.attach(backend));
      state.fire(backend.getState());
      status.fire(backend.getStatus());
      if (backend.profile !== before) profile.fire(backend.profile);
    },
    isRemote: () => current !== local,
  };
}

export function createSwitchablePlayer(local: Player): SwitchablePlayer {
  let current = local;
  const state = relay<Player, [PlayerState]>((b, fn) => b.subscribe(fn));
  const frames = relay<Player, Parameters<Parameters<Player['onFrame']>[0]>>((b, fn) => b.onFrame(fn));
  state.attach(local);
  frames.attach(local);

  return {
    play: (program, params) => current.play(program, params),
    stop: () => current.stop(),
    setParam: (key, value) => current.setParam(key, value),
    getState: () => current.getState(),
    subscribe: state.add,
    onFrame: frames.add,
    nativeStart: (program, params) => current.nativeStart(program, params),
    use(backend) {
      if (backend === current) return;
      current = backend;
      state.attach(backend);
      frames.attach(backend);
      state.fire(backend.getState());
    },
  };
}
