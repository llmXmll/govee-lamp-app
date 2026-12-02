import { stashWarnings, takeWarnings } from './pendingWarnings';

describe('pending normalizer warnings', () => {
  it('hands the warnings to the next screen exactly once', () => {
    stashWarnings('prog-1', ['Speed clamped to 10.']);
    expect(takeWarnings('prog-1')).toEqual(['Speed clamped to 10.']);
    expect(takeWarnings('prog-1')).toEqual([]);
    expect(takeWarnings('prog-other')).toEqual([]);
  });

  it('keeps nothing for an empty list', () => {
    stashWarnings('prog-2', []);
    expect(takeWarnings('prog-2')).toEqual([]);
  });
});
