import { quadFromArray, quadToArray } from '../src/domain/geometry';
import { parsePreferences } from '../src/domain/preferences';
import { DEFAULT_PREFERENCES } from '../src/domain/types';
import { formatBytes, newId, pageCountLabel } from '../src/utils/format';

describe('geometry bridge format', () => {
  it('round-trips quads in TL, TR, BR, BL order', () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8];
    const q = quadFromArray(a);
    expect(q.topRight).toEqual({ x: 3, y: 4 });
    expect(q.bottomLeft).toEqual({ x: 7, y: 8 });
    expect(quadToArray(q)).toEqual(a);
  });
  it('rejects malformed input', () => {
    expect(() => quadFromArray([1, 2, 3])).toThrow();
  });
});

describe('parsePreferences', () => {
  it('falls back to defaults for missing or corrupt data', () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences('')).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences('{not json')).toEqual(DEFAULT_PREFERENCES);
  });
  it('keeps valid values and drops invalid ones', () => {
    const p = parsePreferences(
      JSON.stringify({ defaultPageSize: 'LETTER', defaultQuality: 'ultra' }),
    );
    expect(p.defaultPageSize).toBe('LETTER');
    expect(p.defaultQuality).toBe(DEFAULT_PREFERENCES.defaultQuality);
  });
});

describe('format', () => {
  it.each([
    [0, '0 B'],
    [512, '512 B'],
    [1536, '1.5 KB'],
    [2.4 * 1024 * 1024, '2.4 MB'],
    [25 * 1024 * 1024, '25 MB'],
  ])('formatBytes(%p) = %p', (n, s) => expect(formatBytes(n)).toBe(s));
  it('pluralises page counts', () => {
    expect(pageCountLabel(1)).toBe('1 page');
    expect(pageCountLabel(3)).toBe('3 pages');
  });
  it('generates unique ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, newId));
    expect(ids.size).toBe(1000);
  });
});
