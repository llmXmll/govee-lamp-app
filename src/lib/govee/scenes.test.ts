import scenesJson from '../../../docs/research/h8076_scenes.json';
import { ALL_SCENE_DATA, findScene, SCENE_CATALOG, type SceneInfo } from './scenes';

const FIRMWARE_CODES = [2, 22, 35, 36, 38, 40, 41, 50, 99];
const LEGACY_CODES = [34, 10231, 10232];

/** The plan 1 catalog, kept verbatim for the nine firmware scenes. */
const PLAN1_FIRMWARE: Pick<SceneInfo, 'code' | 'name' | 'emoji' | 'category'>[] = [
  { code: 2, name: 'Night Light', emoji: '🌙', category: 'calm' },
  { code: 22, name: 'Rainbow', emoji: '🌈', category: 'party' },
  { code: 35, name: 'Ripple', emoji: '💧', category: 'nature' },
  { code: 36, name: 'Stacking', emoji: '🧱', category: 'party' },
  { code: 38, name: 'Bouncing Ball', emoji: '🏀', category: 'party' },
  { code: 40, name: 'Bubble', emoji: '🫧', category: 'calm' },
  { code: 41, name: 'Fireworks', emoji: '🎆', category: 'party' },
  { code: 50, name: 'Meteor', emoji: '☄️', category: 'nature' },
  { code: 99, name: 'White Light', emoji: '💡', category: 'white' },
];

function fromBase64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

describe('SCENE_CATALOG', () => {
  test('has 110 scenes: 9 firmware, then 101 library', () => {
    expect(SCENE_CATALOG).toHaveLength(110);
    expect(SCENE_CATALOG.slice(0, 9).every((s) => s.kind === 'firmware')).toBe(true);
    expect(SCENE_CATALOG.slice(9).every((s) => s.kind === 'library')).toBe(true);
    expect(SCENE_CATALOG.filter((s) => s.kind === 'library')).toHaveLength(101);
  });

  test('firmware first, codes [2, 22, 35, 36, 38, 40, 41, 50, 99], keeping the current emoji and category', () => {
    const firmware = SCENE_CATALOG.slice(0, 9);
    expect(firmware.map((s) => s.code)).toEqual(FIRMWARE_CODES);
    for (const expected of PLAN1_FIRMWARE) {
      const scene = findScene(expected.code);
      expect(scene).toMatchObject(expected);
      expect(scene?.sceneType).toBe(0);
      expect(scene?.status).toBe('confirmed');
      expect(scene?.param).toBeUndefined();
    }
  });

  test('legacy codes 34, 10231, 10232 are not in SCENE_CATALOG but are in ALL_SCENE_DATA', () => {
    for (const code of LEGACY_CODES) {
      expect(findScene(code)).toBeUndefined();
      expect(SCENE_CATALOG.some((s) => s.code === code)).toBe(false);
      const legacy = ALL_SCENE_DATA.find((s) => s.code === code);
      expect(legacy?.kind).toBe('legacy');
      expect(legacy?.status).toBe('unknown');
    }
    expect(ALL_SCENE_DATA).toHaveLength(113);
    expect(ALL_SCENE_DATA.slice(0, 110)).toEqual(SCENE_CATALOG);
    expect(ALL_SCENE_DATA.find((s) => s.code === 10231)?.param).toBe(
      scenesJson.find((s) => s.code === 10231)?.paramBase64,
    );
  });

  test('every library scene has sceneType 2 and a param; fromBase64(findScene(2461).param).length === 28', () => {
    const library = SCENE_CATALOG.filter((s) => s.kind === 'library');
    for (const scene of library) {
      expect(scene.sceneType).toBe(2);
      expect(scene.status).toBe('likely');
      expect(typeof scene.param).toBe('string');
      expect(scene.param?.length).toBeGreaterThan(0);
      expect(scene.param).toBe(scenesJson.find((s) => s.code === scene.code)?.paramBase64);
    }
    const study = findScene(2461);
    expect(study?.name).toBe('Study');
    expect(fromBase64(study?.param ?? '')).toHaveLength(28);
  });

  test('every catalog scene has cloud {id, paramId}; findScene(2).cloud === {id:1245, paramId:1320}', () => {
    for (const scene of SCENE_CATALOG) {
      expect(scene.cloud).toEqual({ id: expect.any(Number), paramId: expect.any(Number) });
    }
    expect(findScene(2)?.cloud).toEqual({ id: 1245, paramId: 1320 });
    expect(findScene(2461)?.cloud).toEqual({ id: 2697, paramId: 2805 });
  });

  test('names are unique; "Rainbow" is 22 and "Rainbow B" is 10188', () => {
    const names = SCENE_CATALOG.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    const codes = SCENE_CATALOG.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(SCENE_CATALOG.find((s) => s.name === 'Rainbow')?.code).toBe(22);
    expect(SCENE_CATALOG.find((s) => s.name === 'Rainbow B')?.code).toBe(10188);
  });

  test('category: Natural -> nature, Festival/Funny -> party, Life/Emotion -> calm, Art Styles -> other; 99 -> white', () => {
    const byGroup: Record<string, SceneInfo['category']> = {
      Natural: 'nature',
      Festival: 'party',
      Funny: 'party',
      Life: 'calm',
      Emotion: 'calm',
      'Art Styles': 'other',
    };
    const library = SCENE_CATALOG.filter((s) => s.kind === 'library');
    for (const scene of library) {
      expect(scene.group).toBe(scenesJson.find((s) => s.code === scene.code)?.category);
      expect(scene.category).toBe(byGroup[scene.group ?? '']);
    }
    expect(Object.keys(byGroup).sort()).toEqual([...new Set(library.map((s) => s.group))].sort());
    expect(findScene(99)?.category).toBe('white');
    expect(findScene(10188)?.category).toBe('nature');
  });

  test('library scenes are ordered by group (Life, Funny, Natural, Emotion, Festival, Art Styles), then name', () => {
    const order = ['Life', 'Funny', 'Natural', 'Emotion', 'Festival', 'Art Styles'];
    const library = SCENE_CATALOG.filter((s) => s.kind === 'library');
    const sorted = [...library].sort(
      (a, b) =>
        order.indexOf(a.group ?? '') - order.indexOf(b.group ?? '') || a.name.localeCompare(b.name, 'en'),
    );
    expect(library.map((s) => s.code)).toEqual(sorted.map((s) => s.code));
    expect(library[0]?.group).toBe('Life');
  });
});
