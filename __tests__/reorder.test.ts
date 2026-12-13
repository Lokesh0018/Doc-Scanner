import { indexAt, previewOrder } from '../src/components/ReorderableGrid';

describe('reorderable grid maths', () => {
  // 2 columns, 100×140 cells, 10 px gap, 5 items
  const at = (x: number, y: number) => indexAt(x, y, 2, 100, 140, 10, 5);

  it('maps points to cells', () => {
    expect(at(5, 5)).toBe(0);
    expect(at(150, 5)).toBe(1);
    expect(at(5, 160)).toBe(2);
    expect(at(150, 300)).toBe(5 - 1); // row 2 col 1 → index 5 clamped to last item (4)
  });

  it('clamps outside points to the item range', () => {
    expect(at(-50, -50)).toBe(0);
    expect(at(999, 9999)).toBe(4);
  });

  it('previews the order while dragging without mutating input', () => {
    const items = ['a', 'b', 'c', 'd'];
    expect(previewOrder(items, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(previewOrder(items, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(previewOrder(items, 1, 1)).toBe(items);
    expect(items).toEqual(['a', 'b', 'c', 'd']);
  });
});
