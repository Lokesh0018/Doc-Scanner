import {
  clampCrop,
  cropFromSource,
  cropInsets,
  cropMinSize,
  cropToPixels,
  cropToSource,
  dragCrop,
  FULL_CROP,
  isFullCrop,
  replaceSignatureImage,
  stepCropEdge,
  type ExtractionFrame,
} from '../src/domain/signatures';
import {
  addSignature,
  clampRect,
  clampSensitivity,
  countByPage,
  DEFAULT_SENSITIVITY,
  heightFor,
  initialRect,
  MIN_STAMP_WIDTH,
  moveRect,
  nextSignatureName,
  nudgeRect,
  parseSignatures,
  removeSignature,
  renameSignature,
  resizeFromCorner,
  scaleRect,
  serializeSignatures,
  signatureFileName,
  signedTitle,
  signSources,
  toFractions,
  toPixels,
  touchDistance,
  type Placement,
  type Rect,
  type Signature,
} from '../src/domain/signatures';

const sig = (id: string, name = 'Signature'): Signature => ({
  id,
  name,
  uri: `file:///data/folio/signatures/${id}.png`,
  width: 600,
  height: 200,
  createdAt: 1,
});

const close = (a: Rect, b: Rect) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
  expect(a.width).toBeCloseTo(b.width, 6);
  expect(a.height).toBeCloseTo(b.height, 6);
};

const inside = (r: Rect) => {
  expect(r.x).toBeGreaterThanOrEqual(0);
  expect(r.y).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width).toBeLessThanOrEqual(1 + 1e-9);
  expect(r.y + r.height).toBeLessThanOrEqual(1 + 1e-9);
};

describe('signature index', () => {
  it('round-trips through serialize/parse', () => {
    const list = [sig('a', 'Mine'), sig('b', 'Initials')];
    expect(parseSignatures(serializeSignatures(list))).toEqual(list);
  });

  it('tolerates bad input', () => {
    expect(parseSignatures(null)).toEqual([]);
    expect(parseSignatures('')).toEqual([]);
    expect(parseSignatures('{nope')).toEqual([]);
    expect(parseSignatures('42')).toEqual([]);
    expect(parseSignatures('{"items":"x"}')).toEqual([]);
  });

  it('accepts a bare array and drops invalid or duplicate entries', () => {
    const json = JSON.stringify([
      sig('a'),
      { ...sig('a'), name: 'dup' },
      { ...sig('b'), uri: 'content://x' },
      { ...sig('c'), width: 0 },
      { ...sig('d'), height: 'x' },
      { ...sig('e'), name: '   ', createdAt: 'x' },
      null,
      'str',
    ]);
    const out = parseSignatures(json);
    expect(out.map(s => s.id)).toEqual(['a', 'e']);
    expect(out[1]).toMatchObject({ name: 'Signature', createdAt: 0 });
  });

  it('names new signatures without clashes', () => {
    expect(nextSignatureName([])).toBe('Signature');
    expect(nextSignatureName([{ name: 'signature' }])).toBe('Signature 2');
    expect(nextSignatureName([{ name: 'Signature' }, { name: 'Signature 2' }])).toBe('Signature 3');
  });

  it('adds newest first, renames and removes', () => {
    let list = addSignature([sig('a')], sig('b'));
    expect(list.map(s => s.id)).toEqual(['b', 'a']);
    list = renameSignature(list, 'a', '  My   name ');
    expect(list[1]!.name).toBe('My name');
    expect(renameSignature(list, 'a', '   ')).toBe(list);
    expect(removeSignature(list, 'b').map(s => s.id)).toEqual(['a']);
  });

  it('makes safe PNG file names', () => {
    expect(signatureFileName('John/Doe: "final"')).toBe('John Doe final.png');
    expect(signatureFileName('...')).toBe('Signature.png');
    expect(signatureFileName('')).toBe('Signature.png');
    expect(signedTitle('Lease')).toBe('Lease (signed)');
  });

  it('clamps sensitivity', () => {
    expect(clampSensitivity(-1)).toBe(0);
    expect(clampSensitivity(2)).toBe(1);
    expect(clampSensitivity(0.33)).toBe(0.35);
    expect(clampSensitivity(NaN)).toBe(DEFAULT_SENSITIVITY);
  });
});

describe('placement maths', () => {
  const A4 = 210 / 297;

  it('keeps the image undistorted on the page', () => {
    // 3:1 image, 0.3 of an A4 page wide → in points: w = 0.3*210, h = w/3.
    const h = heightFor(0.3, 3, A4);
    expect((h * 297) / ((0.3 * 210) / 3)).toBeCloseTo(1, 6);
  });

  it('starts centred horizontally, inside the page', () => {
    const r = initialRect(3, A4);
    inside(r);
    expect(r.x + r.width / 2).toBeCloseTo(0.5, 6);
    expect(r.height).toBeCloseTo(heightFor(r.width, 3, A4), 6);
  });

  it('shrinks very tall images to half the page height', () => {
    const r = initialRect(0.2, A4);
    expect(r.height).toBeCloseTo(0.5, 6);
    expect(r.height).toBeCloseTo(heightFor(r.width, 0.2, A4), 6);
    inside(r);
  });

  it('falls back on invalid aspects', () => {
    inside(initialRect(NaN, 0));
  });

  it('drags and clamps to the page', () => {
    const r = { x: 0.4, y: 0.4, width: 0.2, height: 0.1 };
    close(moveRect(r, 0.1, -0.1), { x: 0.5, y: 0.3, width: 0.2, height: 0.1 });
    close(moveRect(r, 5, 5), { x: 0.8, y: 0.9, width: 0.2, height: 0.1 });
    close(moveRect(r, -5, -5), { x: 0, y: 0, width: 0.2, height: 0.1 });
  });

  it('nudges by a step', () => {
    const r = { x: 0.4, y: 0.4, width: 0.2, height: 0.1 };
    expect(nudgeRect(r, 'left').x).toBeCloseTo(0.39, 6);
    expect(nudgeRect(r, 'right').x).toBeCloseTo(0.41, 6);
    expect(nudgeRect(r, 'up').y).toBeCloseTo(0.39, 6);
    expect(nudgeRect(r, 'down').y).toBeCloseTo(0.41, 6);
  });

  it('clampRect shrinks oversize rects', () => {
    close(clampRect({ x: -1, y: 2, width: 3, height: 0.5 }), {
      x: 0,
      y: 0.5,
      width: 1,
      height: 0.5,
    });
  });

  it('scales around the centre keeping the aspect ratio', () => {
    const r = { x: 0.4, y: 0.4, width: 0.2, height: 0.1 };
    const s = scaleRect(r, 1.5);
    close(s, { x: 0.35, y: 0.375, width: 0.3, height: 0.15 });
    expect(s.width / s.height).toBeCloseTo(2, 6);
  });

  it('limits scaling to the minimum width and the page', () => {
    const r = { x: 0.4, y: 0.4, width: 0.2, height: 0.1 };
    expect(scaleRect(r, 0.01).width).toBeCloseTo(MIN_STAMP_WIDTH, 6);
    const big = scaleRect(r, 100);
    expect(big.width).toBeCloseTo(1, 6);
    expect(big.height).toBeCloseTo(0.5, 6);
    inside(big);
    // Near an edge: grows, then moves back inside.
    const edge = scaleRect({ x: 0.85, y: 0.9, width: 0.15, height: 0.1 }, 2);
    inside(edge);
    expect(edge.width).toBeCloseTo(0.3, 6);
    expect(scaleRect(r, 0)).toBe(r);
    expect(scaleRect(r, NaN)).toBe(r);
  });

  it('resizes from the corner with the top-left fixed', () => {
    const r = { x: 0.2, y: 0.2, width: 0.2, height: 0.1 };
    const g = resizeFromCorner(r, 0.1, 0);
    close(g, { x: 0.2, y: 0.2, width: 0.3, height: 0.15 });
    // Larger relative change wins (dy here).
    close(resizeFromCorner(r, 0.01, 0.05), { x: 0.2, y: 0.2, width: 0.3, height: 0.15 });
    // Never past the page edge.
    const max = resizeFromCorner(r, 5, 5);
    expect(max.x).toBeCloseTo(0.2, 9);
    expect(max.x + max.width).toBeCloseTo(1, 6);
    expect(max.width / max.height).toBeCloseTo(2, 6);
    // Never below the minimum width.
    expect(resizeFromCorner(r, -5, -5).width).toBeCloseTo(MIN_STAMP_WIDTH, 6);
  });

  it('converts between pixels and fractions', () => {
    const px = { x: 30, y: 40, width: 60, height: 20 };
    const f = toFractions(px, 300, 400);
    close(f, { x: 0.1, y: 0.1, width: 0.2, height: 0.05 });
    close(toPixels(f, 300, 400), px);
    close(toFractions(px, 0, 400), { x: 0, y: 0, width: 0, height: 0 });
  });

  it('measures pinch distance', () => {
    expect(touchDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
});

describe('signSources', () => {
  const p = (page: number, key: string): Placement => ({
    key,
    page,
    signatureId: 's',
    uri: 'file:///sig.png',
    x: 0.1,
    y: 0.2,
    width: 0.3,
    height: 0.1,
  });

  it('keeps every page and adds stamps to their pages', () => {
    const src = signSources('file:///doc.pdf', 3, [p(0, 'a'), p(2, 'b'), p(2, 'c'), p(9, 'x')]);
    expect(src).toHaveLength(1);
    expect(src[0]!.uri).toBe('file:///doc.pdf');
    expect(src[0]!.pages.map(pg => pg.index)).toEqual([0, 1, 2]);
    expect(src[0]!.pages[0]!.stamps).toHaveLength(1);
    expect(src[0]!.pages[1]!.stamps).toBeUndefined();
    expect(src[0]!.pages[2]!.stamps).toHaveLength(2);
    expect(src[0]!.pages[2]!.stamps![0]).toEqual({
      uri: 'file:///sig.png',
      x: 0.1,
      y: 0.2,
      width: 0.3,
      height: 0.1,
    });
  });

  it('returns nothing for an empty document and counts per page', () => {
    expect(signSources('file:///doc.pdf', 0, [p(0, 'a')])).toEqual([]);
    expect(countByPage([p(0, 'a'), p(2, 'b'), p(2, 'c')])).toEqual({ 0: 1, 2: 2 });
  });
});

describe('signature crop', () => {
  const min = cropMinSize(400, 100); // 16 px → 0.04 × 0.16
  const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);

  it('min size is MIN_CROP_PX of the image, never more than the image', () => {
    expect(min).toEqual({ width: 0.04, height: 0.16 });
    expect(cropMinSize(8, 8)).toEqual({ width: 1, height: 1 });
    expect(cropMinSize(0, NaN)).toEqual({ width: 1, height: 1 });
  });

  it('clampCrop keeps the box inside and at least min size', () => {
    expect(clampCrop({ x: 0.9, y: -0.2, width: 0.5, height: 0.5 }, min)).toEqual({
      x: 0.5,
      y: 0,
      width: 0.5,
      height: 0.5,
    });
    const tiny = clampCrop({ x: 0.5, y: 0.5, width: 0.001, height: 0.001 }, min);
    near(tiny.width, 0.04);
    near(tiny.height, 0.16);
    near(tiny.x + tiny.width / 2, 0.5005); // grown around its centre
    expect(clampCrop({ x: NaN, y: 0, width: 2, height: 1 }, min)).toEqual(FULL_CROP);
  });

  it('isFullCrop', () => {
    expect(isFullCrop(FULL_CROP)).toBe(true);
    expect(isFullCrop({ x: 0.0005, y: 0, width: 0.9995, height: 1 })).toBe(true);
    expect(isFullCrop({ x: 0.1, y: 0, width: 0.9, height: 1 })).toBe(false);
  });

  it('corner drag moves only its two edges; the opposite corner stays', () => {
    const r = dragCrop(FULL_CROP, 'tl', 0.2, 0.3, min);
    expect(r).toEqual({ x: 0.2, y: 0.3, width: 0.8, height: 0.7 });
    const br = dragCrop(r, 'br', -0.1, -0.1, min);
    near(br.x, 0.2);
    near(br.y, 0.3);
    near(br.width, 0.7);
    near(br.height, 0.6);
  });

  it('edge drag ignores the other axis', () => {
    expect(dragCrop(FULL_CROP, 'left', 0.25, 0.4, min)).toEqual({
      x: 0.25,
      y: 0,
      width: 0.75,
      height: 1,
    });
    const b = dragCrop(FULL_CROP, 'bottom', 0.3, -0.5, min);
    expect(b).toEqual({ x: 0, y: 0, width: 1, height: 0.5 });
  });

  it('drags stop at the image border and at the min size', () => {
    expect(dragCrop(FULL_CROP, 'tr', 0.5, -0.5, min)).toEqual(FULL_CROP);
    const squeezed = dragCrop({ x: 0.2, y: 0.2, width: 0.5, height: 0.5 }, 'left', 5, 0, min);
    near(squeezed.x, 0.66);
    near(squeezed.width, 0.04);
    near(squeezed.x + squeezed.width, 0.7); // the right edge did not move
    const flat = dragCrop({ x: 0, y: 0.2, width: 1, height: 0.5 }, 'top', 0, 1, min);
    near(flat.height, 0.16);
    near(flat.y + flat.height, 0.7);
  });

  it('move keeps the size and stays inside', () => {
    const r = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
    const m = dragCrop(r, 'move', 0.1, -0.1, min);
    near(m.x, 0.3);
    near(m.y, 0.1);
    expect(m.width).toBe(0.5);
    expect(m.height).toBe(0.5);
    expect(dragCrop(r, 'move', 1, 1, min)).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
    expect(dragCrop(r, 'move', NaN, 0, min)).toEqual(r);
  });

  it('inset steppers move one edge in or out', () => {
    const r = stepCropEdge(FULL_CROP, 'right', true, min, 0.1);
    near(r.width, 0.9);
    expect(r.x).toBe(0);
    const back = stepCropEdge(r, 'right', false, min, 0.1);
    near(back.width, 1);
    expect(stepCropEdge(FULL_CROP, 'top', false, min, 0.1)).toEqual(FULL_CROP);
    const t = stepCropEdge(FULL_CROP, 'top', true, min, 0.1);
    near(t.y, 0.1);
    near(t.height, 0.9);
    expect(cropInsets({ x: 0.1, y: 0.05, width: 0.7, height: 0.9 })).toEqual({
      left: 10,
      top: 5,
      right: 20,
      bottom: 5,
    });
  });

  it('cropToPixels rounds outwards, ≥ 1 px, inside the image', () => {
    expect(cropToPixels(FULL_CROP, 400, 100)).toEqual({ x: 0, y: 0, width: 400, height: 100 });
    expect(cropToPixels({ x: 0.1005, y: 0.25, width: 0.5, height: 0.5 }, 400, 100)).toEqual({
      x: 40,
      y: 25,
      width: 201,
      height: 50,
    });
    expect(cropToPixels({ x: 1, y: 1, width: 0, height: 0 }, 400, 100)).toEqual({
      x: 399,
      y: 99,
      width: 1,
      height: 1,
    });
  });

  describe('carrying a crop across re-extractions', () => {
    // Source 1000×500; first extraction is the ink box at (100, 50) 400×200.
    const a: ExtractionFrame = {
      width: 400,
      height: 200,
      offsetX: 100,
      offsetY: 50,
      sourceWidth: 1000,
      sourceHeight: 500,
    };
    const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }; // (200,100)–(400,200) in source

    it('maps to source fractions and back unchanged', () => {
      const src = cropToSource(crop, a);
      near(src.x, 0.2);
      near(src.y, 0.2);
      near(src.width, 0.2);
      near(src.height, 0.2);
      const back = cropFromSource(src, a, cropMinSize(a.width, a.height))!;
      near(back.x, crop.x);
      near(back.y, crop.y);
      near(back.width, crop.width);
      near(back.height, crop.height);
    });

    it('keeps the same photo area when the auto-crop box grows', () => {
      // Higher sensitivity: ink box now (0, 0) 800×400.
      const b: ExtractionFrame = { ...a, width: 800, height: 400, offsetX: 0, offsetY: 0 };
      const r = cropFromSource(cropToSource(crop, a), b, cropMinSize(b.width, b.height))!;
      near(r.x, 0.25); // 200 / 800
      near(r.y, 0.25); // 100 / 400
      near(r.width, 0.25);
      near(r.height, 0.25);
    });

    it('clips to the new box when it shrinks, and resets when there is no overlap', () => {
      const c: ExtractionFrame = { ...a, width: 150, height: 100, offsetX: 300, offsetY: 150 };
      const r = cropFromSource(cropToSource(crop, a), c, cropMinSize(c.width, c.height))!;
      expect(r.x).toBe(0);
      expect(r.y).toBe(0);
      near(r.width, 100 / 150);
      near(r.height, 50 / 100);
      const far: ExtractionFrame = { ...a, offsetX: 600, offsetY: 300, width: 100, height: 100 };
      expect(cropFromSource(cropToSource(crop, a), far, cropMinSize(100, 100))).toBeNull();
      expect(cropFromSource(crop, { ...a, sourceWidth: 0 }, min)).toBeNull();
    });
  });

  it('replaceSignatureImage swaps the PNG only', () => {
    const list = [
      { id: 'a', name: 'A', uri: 'file:///a.png', width: 10, height: 5, createdAt: 1 },
      { id: 'b', name: 'B', uri: 'file:///b.png', width: 10, height: 5, createdAt: 2 },
    ];
    const next = replaceSignatureImage(list, 'b', { uri: 'file:///c.png', width: 4, height: 3 });
    expect(next[0]).toBe(list[0]);
    expect(next[1]).toEqual({ ...list[1], uri: 'file:///c.png', width: 4, height: 3 });
    expect(replaceSignatureImage(list, 'b', { uri: 'content://x', width: 4, height: 3 })).toBe(
      list,
    );
  });
});
