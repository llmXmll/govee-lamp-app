import { LightProgramSchema } from './program';
import { renderFrame } from './render';
import {
  allProfiles,
  BUILTIN_PROFILES,
  cleanEngineProfiles,
  cleanEngineValues,
  DEFAULT_ENGINE,
  ENGINE_TEST_PROGRAM,
  engineShareText,
  formatSoftness,
  makeProfile,
  matchingProfile,
  MAX_CUSTOM_PROFILES,
  nextProfileName,
  softnessSigma,
  type EngineProfile,
} from './engineProfile';

const custom = (n: number, over: Partial<EngineProfile> = {}): EngineProfile => ({ id: `c${n}`, name: `Custom ${n}`, rateHz: 30, softness: 35, speed: 80, ...over });

describe('engine profiles', () => {
  test('the test glide is a valid animated program that renders a moving band', () => {
    expect(LightProgramSchema.safeParse(ENGINE_TEST_PROGRAM).success).toBe(true);
    const a = renderFrame(ENGINE_TEST_PROGRAM, 0, {}, 14);
    const b = renderFrame(ENGINE_TEST_PROGRAM, 1500, {}, 14);
    expect(a.colors).toHaveLength(14);
    expect(b.colors).not.toEqual(a.colors);
    expect(new Set(a.colors.map((c) => c.r)).size).toBeGreaterThan(3);
  });

  test('built in: Sharp sends frames as rendered, Soft blends, both at 40 a second; the default is Sharp', () => {
    expect(BUILTIN_PROFILES.map((p) => p.name)).toEqual(['Sharp', 'Soft']);
    expect(BUILTIN_PROFILES[0]).toMatchObject({ rateHz: 40, softness: 0, speed: 100 });
    expect(BUILTIN_PROFILES[1]).toMatchObject({ rateHz: 40, softness: 70, speed: 100 });
    expect(matchingProfile(DEFAULT_ENGINE, [])?.id).toBe('sharp');
  });

  test('cleanEngineValues clamps, snaps to the step and falls back per field', () => {
    expect(cleanEngineValues({ rateHz: 99, softness: -4, speed: 62 })).toEqual({ rateHz: 40, softness: 0, speed: 60 });
    expect(cleanEngineValues({ rateHz: 'fast', softness: 33 })).toEqual({ rateHz: 40, softness: 35, speed: 100 });
    expect(cleanEngineValues(null)).toEqual(DEFAULT_ENGINE);
    expect(cleanEngineValues({ rateHz: NaN }, { rateHz: 20, softness: 10, speed: 50 })).toEqual({ rateHz: 20, softness: 10, speed: 50 });
  });

  test('cleanEngineProfiles keeps well-formed, uniquely named-by-id customs and never a built-in id', () => {
    const cleaned = cleanEngineProfiles([custom(1), { id: 'sharp', name: 'Fake', rateHz: 1 }, custom(1, { name: 'Twin' }), { id: 'x' }, custom(2, { name: '   ', rateHz: 500 }), custom(3, { rateHz: 500 })]);
    expect(cleaned.map((p) => p.id)).toEqual(['c1', 'c3']);
    expect(cleaned[1]!.rateHz).toBe(40);
    expect(cleanEngineProfiles('nope')).toEqual([]);
    expect(cleanEngineProfiles(Array.from({ length: 30 }, (_, i) => custom(i)))).toHaveLength(MAX_CUSTOM_PROFILES);
  });

  test('softnessSigma: 0 is no blur, 100 is 2.5 segments, Soft is 1.75', () => {
    expect(softnessSigma(0)).toBe(0);
    expect(softnessSigma(100)).toBe(2.5);
    expect(softnessSigma(70)).toBeCloseTo(1.75);
    expect(softnessSigma(900)).toBe(2.5);
  });

  test('matchingProfile: exact values only; built-ins win over a custom twin; null when hand tuned', () => {
    expect(matchingProfile({ rateHz: 40, softness: 70, speed: 100 }, [])?.id).toBe('soft');
    expect(matchingProfile({ rateHz: 30, softness: 35, speed: 80 }, [custom(1)])?.id).toBe('c1');
    expect(matchingProfile({ rateHz: 40, softness: 0, speed: 100 }, [custom(1, { rateHz: 40, softness: 0, speed: 100 })])?.id).toBe('sharp');
    expect(matchingProfile({ rateHz: 31, softness: 35, speed: 80 }, [custom(1)])).toBeNull();
  });

  test('nextProfileName skips names in use; makeProfile trims, refuses empty names, taken ids and a full list', () => {
    expect(nextProfileName([])).toBe('Custom 1');
    expect(nextProfileName([custom(1), custom(3)])).toBe('Custom 2');
    expect(makeProfile('  Velvet  ', { rateHz: 33, softness: 42, speed: 100 }, [], 'id1')).toEqual({ id: 'id1', name: 'Velvet', rateHz: 33, softness: 40, speed: 100 });
    expect(makeProfile('   ', DEFAULT_ENGINE, [], 'id1')).toBeNull();
    expect(makeProfile('A', DEFAULT_ENGINE, [custom(1)], 'c1')).toBeNull();
    expect(makeProfile('A', DEFAULT_ENGINE, [], 'soft')).toBeNull();
    expect(makeProfile('A', DEFAULT_ENGINE, Array.from({ length: MAX_CUSTOM_PROFILES }, (_, i) => custom(i)), 'new')).toBeNull();
  });

  test('allProfiles lists the built-ins first; the share text names the match and carries the values', () => {
    expect(allProfiles([custom(1)]).map((p) => p.id)).toEqual(['sharp', 'soft', 'c1']);
    expect(engineShareText({ rateHz: 40, softness: 70, speed: 100 }, [])).toBe('Lamp Studio engine "Soft": {"rateHz":40,"softness":70,"speed":100}');
    expect(engineShareText({ rateHz: 22, softness: 5, speed: 100 }, [])).toContain('"Unsaved"');
    expect(formatSoftness(0)).toBe('Sharp');
    expect(formatSoftness(35)).toBe('35%');
  });
});
