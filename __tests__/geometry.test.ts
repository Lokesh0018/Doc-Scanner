import {
  clampPoint,
  fitContain,
  fullQuad,
  isConvexQuad,
  quadArea,
  quadFromPoints,
  quadProblem,
  scaleQuad,
  toImage,
  toView,
} from '../src/domain/geometry';

const img = { width: 3000, height: 4000 };

describe('quad validation', () => {
  it('accepts the full image and a typical angled page', () => {
    expect(quadProblem(fullQuad(img), img)).toBeNull();
    const q = quadFromPoints([
      { x: 300, y: 250 },
      { x: 2700, y: 400 },
      { x: 2800, y: 3700 },
      { x: 200, y: 3600 },
    ]);
    expect(quadProblem(q, img)).toBeNull();
  });

  it('rejects crossed (bow-tie) corners', () => {
    const crossed = quadFromPoints([
      { x: 0, y: 0 },
      { x: 3000, y: 4000 },
      { x: 3000, y: 0 },
      { x: 0, y: 4000 },
    ]);
    expect(isConvexQuad(crossed)).toBe(false);
    expect(quadProblem(crossed, img)).toBe('crossed');
  });

  it('rejects a concave (dented) shape', () => {
    const dent = quadFromPoints([
      { x: 0, y: 0 },
      { x: 3000, y: 0 },
      { x: 1500, y: 500 },
      { x: 0, y: 4000 },
    ]);
    expect(isConvexQuad(dent)).toBe(false);
  });

  it('rejects slivers smaller than 2% of the image', () => {
    const tiny = quadFromPoints([
      { x: 10, y: 10 },
      { x: 200, y: 10 },
      { x: 200, y: 200 },
      { x: 10, y: 200 },
    ]);
    expect(quadProblem(tiny, img)).toBe('tooSmall');
  });

  it('computes area', () => {
    expect(quadArea(fullQuad({ width: 10, height: 20 }))).toBe(200);
  });
});

describe('fit transform', () => {
  it('maps image ↔ view consistently with contain-fit letterboxing', () => {
    const t = fitContain(img, { width: 360, height: 600 });
    expect(t.scale).toBeCloseTo(0.12);
    expect(t.offsetX).toBeCloseTo(0);
    expect(t.offsetY).toBeCloseTo(60);
    const p = { x: 1234, y: 2345 };
    const back = toImage(toView(p, t), t);
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it('clamps drags to the image bounds', () => {
    expect(clampPoint({ x: -5, y: 5000 }, img)).toEqual({ x: 0, y: 4000 });
  });

  it('rescales quads between preview and source pixel spaces', () => {
    const q = scaleQuad(fullQuad({ width: 750, height: 1000 }), 4);
    expect(q.bottomRight).toEqual({ x: 3000, y: 4000 });
  });
});
