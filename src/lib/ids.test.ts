import { newId } from './ids';

describe('newId', () => {
  it('uses the prefix and lowercase base36', () => {
    expect(newId('prog')).toMatch(/^prog-[0-9a-z]{8,}$/);
  });

  it('is unique across many calls', () => {
    expect(new Set(Array.from({ length: 2000 }, () => newId('x'))).size).toBe(2000);
  });
});
