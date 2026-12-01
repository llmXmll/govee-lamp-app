/**
 * A compact picture of the app's current state, sent to Claude with every user message
 * (buildStateNote) so it can refer to existing programs, panels and the lamp.
 */
import { BUILTIN_PROGRAMS } from '../engine/builtins';
import { player } from '../engine/player';
import type { LightProgram, ParamDef, ParamValues, ProgramSpec } from '../engine/program';
import type { LampProfile, LampState, TransportCapabilities } from '../govee/types';
import { lamp, type ConnectionStatus } from '../lamp/service';
import { useAppStore } from '../store/store';
import type { Idea } from '../store/types';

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

/** Reads the lamp service, player, store and built-ins. User items come newest first. */
export function buildSnapshot(): AppSnapshot {
  const { programs, panels, favorites, ideas } = useAppStore.getState();
  const { programId, playing, params } = player.getState();
  return {
    lamp: lamp.getState(),
    status: lamp.getStatus(),
    capabilities: lamp.getTransport()?.capabilities ?? null,
    profile: lamp.profile,
    player: { programId, playing, params },
    programs: [
      ...newestFirst(programs).map((p) => programEntry(p, false)),
      ...BUILTIN_PROGRAMS.map((p) => programEntry(p, true)),
    ],
    panels: newestFirst(panels).map(({ id, name, emoji }) => ({ id, name, emoji })),
    favorites: newestFirst(favorites).map(({ id, name, emoji }) => ({ id, name, emoji })),
    ideas: newestFirst(ideas).map(({ id, title, status }) => ({ id, title, status })),
    localTime: formatLocalTime(new Date()),
  };
}

function programEntry(p: LightProgram, builtin: boolean): AppSnapshot['programs'][number] {
  const { id, name, emoji, kind, description, params } = p;
  return { id, name, emoji, kind, description, params, builtin };
}

/** Last created or edited first; without timestamps, later in the store counts as newer. */
function newestFirst<T extends { createdAt?: number; updatedAt?: number }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index, time: item.updatedAt ?? item.createdAt ?? 0 }))
    .sort((a, b) => b.time - a.time || b.index - a.index)
    .map(({ item }) => item);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');

function formatLocalTime(d: Date): string {
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
