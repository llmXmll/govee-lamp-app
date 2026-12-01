/**
 * A compact picture of the app's current state, sent to Claude with every user message
 * (buildStateNote) so it can refer to existing programs, panels and the lamp.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import type { ConnectionStatus } from '../lamp/service';
import type { LampProfile, LampState, TransportCapabilities } from '../govee/types';
import type { ParamDef, ParamValues, ProgramSpec } from '../engine/program';
import type { Idea } from '../store/types';
import { notImplemented } from '../notImplemented';

export interface AppSnapshot {
  lamp: LampState;
  status: ConnectionStatus;
  capabilities: TransportCapabilities | null;
  profile: LampProfile;
  player: { programId: string | null; playing: boolean; params: ParamValues };
  programs: {
    id: string;
    name: string;
    emoji?: string;
    kind: ProgramSpec['kind'];
    description?: string;
    params?: ParamDef[];
    builtin: boolean;
  }[];
  panels: { id: string; name: string; emoji?: string }[];
  favorites: { id: string; name: string; emoji?: string }[];
  ideas: { id: string; title: string; status: Idea['status'] }[];
  /** Local time, e.g. "Tue 1 Dec, 21:40". */
  localTime: string;
}

/** Reads the lamp service, player, store and built-ins. */
export function buildSnapshot(): AppSnapshot {
  return notImplemented('buildSnapshot');
}
