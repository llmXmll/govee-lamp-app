/**
 * The H8076 scene catalog, built from the research data (docs/research/PROTOCOL.md §4).
 *
 * - 9 firmware scenes (sceneType 0, confirmed for the H8076): one play frame, no upload.
 * - 101 library scenes (sceneType 2, likely): an A3 upload of `param` plus the play frame.
 * - 3 legacy codes (34, 10231, 10232, unknown): kept in ALL_SCENE_DATA for Lamp Lab, hidden
 *   from SCENE_CATALOG until PROTOCOL.md §10.2 step L13 shows they play.
 *
 * Scenes are keyed by code (names drift between library versions). The `emoji` field is data
 * from plan 1; no UI renders it.
 */
import profileJson from '../../../docs/research/h8076_profile.json';
import scenesJson from '../../../docs/research/h8076_scenes.json';
import type { SceneRef } from './types';

export type SceneKind = 'firmware' | 'library' | 'legacy';
export type SceneStatus = 'confirmed' | 'likely' | 'unknown';

export interface SceneInfo extends SceneRef {
  name: string;
  emoji?: string;
  category?: 'calm' | 'party' | 'nature' | 'white' | 'other';
  /** Govee library category: Life, Funny, Natural, Emotion, Festival, Art Styles. */
  group?: string;
  kind?: SceneKind;
  /** Whether the scene is confirmed, likely or unknown for the H8076 (h8076_profile.json). */
  status?: SceneStatus;
  /** Library sceneType: 0 for firmware scenes, 2 for parameterised ones (the A3 upload type byte). */
  sceneType?: number;
}

/** The fields this module reads from h8076_scenes.json. */
interface SceneRow {
  code: number;
  name: string;
  kind: SceneKind;
  category?: string;
  sceneType: number;
  paramBase64?: string;
}

/** The fields this module reads from h8076_profile.json `sceneCodes`. */
interface ProfileRow {
  code: number;
  h8076: SceneStatus;
  cloud?: { id: number; paramId: number };
}

/** The nine firmware scenes in plan 1 order (PROTOCOL.md §4.1). */
const FIRMWARE_CODES = [2, 22, 35, 36, 38, 40, 41, 50, 99];

/** Plan 1 presentation of the nine firmware scenes, kept as it was. */
const FIRMWARE_LOOK: Record<number, Pick<SceneInfo, 'emoji' | 'category'>> = {
  2: { emoji: '🌙', category: 'calm' },
  22: { emoji: '🌈', category: 'party' },
  35: { emoji: '💧', category: 'nature' },
  36: { emoji: '🧱', category: 'party' },
  38: { emoji: '🏀', category: 'party' },
  40: { emoji: '🫧', category: 'calm' },
  41: { emoji: '🎆', category: 'party' },
  50: { emoji: '☄️', category: 'nature' },
  99: { emoji: '💡', category: 'white' },
};

/** Govee library categories in display order. */
const GROUP_ORDER = ['Life', 'Funny', 'Natural', 'Emotion', 'Festival', 'Art Styles'];

const GROUP_CATEGORY: Record<string, NonNullable<SceneInfo['category']>> = {
  Natural: 'nature',
  Festival: 'party',
  Funny: 'party',
  Life: 'calm',
  Emotion: 'calm',
  'Art Styles': 'other',
};

const PROFILE_BY_CODE = new Map(
  (profileJson.sceneCodes as ProfileRow[]).map((row) => [row.code, row] as const),
);

function toSceneInfo(row: SceneRow): SceneInfo {
  const profile = PROFILE_BY_CODE.get(row.code);
  const look = FIRMWARE_LOOK[row.code];
  const scene: SceneInfo = {
    code: row.code,
    name: row.name,
    kind: row.kind,
    sceneType: row.sceneType,
    status: profile?.h8076 ?? 'unknown',
  };
  if (look) {
    scene.emoji = look.emoji;
    scene.category = look.category;
  } else if (row.category) {
    scene.category = GROUP_CATEGORY[row.category] ?? 'other';
  }
  if (row.category) scene.group = row.category;
  if (row.paramBase64) scene.param = row.paramBase64;
  if (profile?.cloud) scene.cloud = { id: profile.cloud.id, paramId: profile.cloud.paramId };
  return scene;
}

function groupRank(scene: SceneInfo): number {
  const rank = GROUP_ORDER.indexOf(scene.group ?? '');
  return rank < 0 ? GROUP_ORDER.length : rank;
}

function byGroupThenName(a: SceneInfo, b: SceneInfo): number {
  return groupRank(a) - groupRank(b) || a.name.localeCompare(b.name, 'en');
}

const ROWS = scenesJson as SceneRow[];

const FIRMWARE_SCENES = FIRMWARE_CODES.map((code) =>
  ROWS.find((row) => row.code === code && row.kind === 'firmware'),
)
  .filter((row): row is SceneRow => row !== undefined)
  .map(toSceneInfo);

const LIBRARY_SCENES = ROWS.filter((row) => row.kind === 'library').map(toSceneInfo).sort(byGroupThenName);

const LEGACY_SCENES = ROWS.filter((row) => row.kind === 'legacy').map(toSceneInfo);

/** Scenes the app offers: firmware first (plan 1 order), then the library by group and name. */
export const SCENE_CATALOG: SceneInfo[] = [...FIRMWARE_SCENES, ...LIBRARY_SCENES];

/** Every known code, legacy included: for the LAN transport and Lamp Lab, never for the scene pickers. */
export const ALL_SCENE_DATA: SceneInfo[] = [...SCENE_CATALOG, ...LEGACY_SCENES];

export function findScene(code: number): SceneInfo | undefined {
  return SCENE_CATALOG.find((s) => s.code === code);
}
