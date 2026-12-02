import { sanitizeScenesPrefs, useScenesPrefs } from './scenesPrefs';

describe('scenesPrefs', () => {
  beforeEach(() => useScenesPrefs.setState({ view: 'grouped', pill: null, recent: [] }));

  it('starts grouped, with no pill chosen and nothing recent', () => {
    expect(useScenesPrefs.getState()).toMatchObject({ view: 'grouped', pill: null, recent: [] });
  });

  it('remembers the view, the pill and what was played (newest first)', () => {
    const s = useScenesPrefs.getState();
    s.setView('all');
    s.setPill('festival');
    s.played(22);
    s.played(2);
    s.played(22);
    expect(useScenesPrefs.getState()).toMatchObject({ view: 'all', pill: 'festival', recent: [22, 2] });
  });

  it('stored data that is missing or malformed takes the defaults', () => {
    expect(sanitizeScenesPrefs(null)).toEqual({ view: 'grouped', pill: null, recent: [] });
    expect(sanitizeScenesPrefs({ view: 'tiles', pill: 'sports', recent: 'x' })).toEqual({ view: 'grouped', pill: null, recent: [] });
    expect(sanitizeScenesPrefs({ view: 'all', pill: 'recent', recent: [1, 'a', 2.5, 3, 4, 5, 6, 7, 8, 9, 10] })).toEqual({ view: 'all', pill: 'recent', recent: [1, 3, 4, 5, 6, 7, 8, 9] });
  });
});
