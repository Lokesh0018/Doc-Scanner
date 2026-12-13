import type { Quad } from './types';

/** Native bridge format: [tlx, tly, trx, try, brx, bry, blx, bly] in source-image pixels. */
export function quadToArray(q: Quad): number[] {
  return [q.topLeft, q.topRight, q.bottomRight, q.bottomLeft].flatMap(p => [p.x, p.y]);
}

export function quadFromArray(a: number[]): Quad {
  if (a.length !== 8) {
    throw new Error('Expected 8 coordinates');
  }
  return {
    topLeft: { x: a[0], y: a[1] },
    topRight: { x: a[2], y: a[3] },
    bottomRight: { x: a[4], y: a[5] },
    bottomLeft: { x: a[6], y: a[7] },
  };
}

export type Pt = { x: number; y: number };
export type Box = { width: number; height: number };

export const quadPoints = (q: Quad): [Pt, Pt, Pt, Pt] => [
  q.topLeft,
  q.topRight,
  q.bottomRight,
  q.bottomLeft,
];

export const quadFromPoints = ([tl, tr, br, bl]: Pt[]): Quad => ({
  topLeft: tl,
  topRight: tr,
  bottomRight: br,
  bottomLeft: bl,
});

/** Whole image as a quad: used when detection fails, i.e. "no crop". */
export const fullQuad = ({ width, height }: Box): Quad => ({
  topLeft: { x: 0, y: 0 },
  topRight: { x: width, y: 0 },
  bottomRight: { x: width, y: height },
  bottomLeft: { x: 0, y: height },
});

export function quadArea(q: Quad): number {
  const p = quadPoints(q);
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i];
    const b = p[(i + 1) % 4];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Strictly convex and consistently wound (no crossed or folded corners). */
export function isConvexQuad(q: Quad): boolean {
  const p = quadPoints(q);
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i];
    const b = p[(i + 1) % 4];
    const c = p[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const s = Math.sign(cross);
    if (s === 0) {
      return false;
    }
    if (sign === 0) {
      sign = s;
    } else if (s !== sign) {
      return false;
    }
  }
  return true;
}

export type QuadProblem = 'crossed' | 'tooSmall' | null;

/** Validation used to enable/disable "Apply" (DESIGN_SPEC §8.6). Min area: 2% of the image. */
export function quadProblem(q: Quad, image: Box): QuadProblem {
  if (!isConvexQuad(q)) {
    return 'crossed';
  }
  if (quadArea(q) < 0.02 * image.width * image.height) {
    return 'tooSmall';
  }
  return null;
}

export const clampPoint = (p: Pt, image: Box): Pt => ({
  x: Math.min(Math.max(p.x, 0), image.width),
  y: Math.min(Math.max(p.y, 0), image.height),
});

/**
 * Mapping between source-image pixels and the on-screen canvas where the image is drawn with
 * "contain" fit. A single transform used for drawing and for drag input keeps them in sync.
 */
export type FitTransform = { scale: number; offsetX: number; offsetY: number };

export function fitContain(image: Box, view: Box): FitTransform {
  const scale = Math.min(view.width / image.width, view.height / image.height);
  return {
    scale,
    offsetX: (view.width - image.width * scale) / 2,
    offsetY: (view.height - image.height * scale) / 2,
  };
}

export const toView = (p: Pt, t: FitTransform): Pt => ({
  x: t.offsetX + p.x * t.scale,
  y: t.offsetY + p.y * t.scale,
});

export const toImage = (p: Pt, t: FitTransform): Pt => ({
  x: (p.x - t.offsetX) / t.scale,
  y: (p.y - t.offsetY) / t.scale,
});

/** Rescales a quad between two pixel spaces of the same image (e.g. preview ↔ source). */
export const scaleQuad = (q: Quad, f: number): Quad =>
  quadFromPoints(quadPoints(q).map(p => ({ x: p.x * f, y: p.y * f })));
