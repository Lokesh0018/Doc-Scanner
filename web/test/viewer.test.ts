import { describe, expect, it } from 'vitest';
import {
  anchorAt,
  clampZoom,
  createLimiter,
  currentPageIndex,
  fitPageZoom,
  fitWidthZoom,
  formatZoom,
  layoutPages,
  loadErrorText,
  normalizeRotation,
  outputScale,
  PAGE_GAP,
  PAGE_PAD,
  parsePageInput,
  referenceSize,
  resolveZoom,
  rotatedSize,
  scrollFor,
  wheelZoom,
  ZOOM_MAX,
  ZOOM_MIN,
  zoomIn,
  zoomOut,
} from '../src/lib/viewer';

describe('zoom steps & clamping', () => {
  it('clamps to the supported range and repairs bad input', () => {
    expect(clampZoom(0.01)).toBe(ZOOM_MIN);
    expect(clampZoom(99)).toBe(ZOOM_MAX);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(-2)).toBe(1);
    expect(clampZoom(1.3)).toBe(1.3);
  });
  it('steps through presets from any value', () => {
    expect(zoomIn(1)).toBe(1.1);
    expect(zoomIn(1.07)).toBe(1.1);
    expect(zoomOut(1)).toBe(0.9);
    expect(zoomOut(1.07)).toBe(1);
    expect(zoomIn(ZOOM_MAX)).toBe(ZOOM_MAX);
    expect(zoomOut(ZOOM_MIN)).toBe(ZOOM_MIN);
    expect(zoomIn(0.1)).toBe(0.33);
  });
  it('wheel zooms smoothly in the right direction and stays clamped', () => {
    expect(wheelZoom(1, -100)).toBeGreaterThan(1);
    expect(wheelZoom(1, 100)).toBeLessThan(1);
    expect(wheelZoom(1, -3, 1)).toBeCloseTo(wheelZoom(1, -48, 0));
    expect(wheelZoom(ZOOM_MAX, -10000)).toBe(ZOOM_MAX);
    expect(wheelZoom(ZOOM_MIN, 10000)).toBe(ZOOM_MIN);
    expect(formatZoom(1.254)).toBe('125%');
  });
});

describe('fit calculations', () => {
  const page = { w: 800, h: 1000 };
  it('fits width and page inside the padded container', () => {
    expect(fitWidthZoom(page, { w: 432, h: 300 })).toBeCloseTo((432 - 2 * PAGE_PAD) / 800);
    expect(fitPageZoom(page, { w: 2000, h: 532 })).toBeCloseTo((532 - 2 * PAGE_PAD) / 1000);
    expect(fitPageZoom(page, { w: 432, h: 5000 })).toBeCloseTo((432 - 2 * PAGE_PAD) / 800);
  });
  it('falls back to 100% before the container is measured', () => {
    expect(fitWidthZoom(page, { w: 0, h: 0 })).toBe(1);
    expect(fitPageZoom({ w: 0, h: 0 }, { w: 500, h: 500 })).toBe(1);
  });
  it('resolves modes; auto never exceeds 125%', () => {
    const big = { w: 5000, h: 3000 };
    expect(resolveZoom('auto', 3, page, big)).toBe(1.25);
    expect(resolveZoom('fit-width', 3, page, big)).toBe(ZOOM_MAX);
    expect(resolveZoom('custom', 2, page, big)).toBe(2);
    expect(resolveZoom('custom', 50, page, big)).toBe(ZOOM_MAX);
  });
  it('rotates sizes and uses the largest page as reference', () => {
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
    expect(rotatedSize(page, 90)).toEqual({ w: 1000, h: 800 });
    expect(rotatedSize(page, 180)).toEqual(page);
    expect(referenceSize([page, { w: 1200, h: 600 }], 0)).toEqual({ w: 1200, h: 1000 });
  });
});

describe('layout & position', () => {
  const sizes = [
    { w: 100, h: 200 },
    { w: 100, h: 200 },
    { w: 300, h: 100 },
  ];
  it('stacks pages vertically and centres them', () => {
    const l = layoutPages(sizes, 2, 0, 500);
    expect(l.boxes[0]).toEqual({ top: PAGE_PAD, left: 216, w: 200, h: 400 });
    expect(l.boxes[1]!.top).toBe(PAGE_PAD + 400 + PAGE_GAP);
    expect(l.width).toBe(632); // widest page (600) + padding exceeds the container
    expect(l.height).toBe(PAGE_PAD + 400 + PAGE_GAP + 400 + PAGE_GAP + 200 + PAGE_PAD);
  });
  it('tracks the current page, including the very end', () => {
    const l = layoutPages(sizes, 1, 0, 500);
    expect(currentPageIndex(l, 0, 100)).toBe(0);
    expect(currentPageIndex(l, 220, 100)).toBe(1);
    expect(currentPageIndex(l, l.height - 100, 100)).toBe(2);
  });
  it('keeps the anchored point under the viewport after zooming', () => {
    const a = layoutPages(sizes, 1, 0, 500);
    const anchor = anchorAt(a, 300, 0, 250, 50);
    const b = layoutPages(sizes, 2, 0, 500);
    const { top } = scrollFor(b, anchor);
    const box = b.boxes[anchor.index]!;
    expect(anchor.index).toBe(1);
    expect((top + 50 - box.top) / box.h).toBeCloseTo(anchor.frac, 2);
  });
  it('caps canvas memory but stays sharp on HiDPI', () => {
    expect(outputScale(800, 1000, 2)).toBe(2);
    expect(outputScale(800, 1000, 0)).toBe(1);
    const s = outputScale(3000, 4000, 2, 8_000_000);
    expect(3000 * s * 4000 * s).toBeLessThanOrEqual(8_000_000 + 1);
  });
});

describe('page input', () => {
  it('parses whole numbers and clamps to the document', () => {
    expect(parsePageInput('3', 12)).toBe(3);
    expect(parsePageInput(' 7 ', 12)).toBe(7);
    expect(parsePageInput('99', 12)).toBe(12);
    expect(parsePageInput('0', 12)).toBe(1);
  });
  it('ignores empty or non-numeric input', () => {
    expect(parsePageInput('', 12)).toBeNull();
    expect(parsePageInput('abc', 12)).toBeNull();
    expect(parsePageInput('2.5', 12)).toBeNull();
    expect(parsePageInput('-1', 12)).toBeNull();
    expect(parsePageInput('1', 0)).toBeNull();
  });
});

describe('helpers', () => {
  it('limits concurrency', async () => {
    const run = createLimiter(2);
    let active = 0;
    let peak = 0;
    const job = () =>
      run(async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise(r => setTimeout(r, 5));
        active--;
      });
    await Promise.all([job(), job(), job(), job(), job()]);
    expect(peak).toBe(2);
  });
  it('explains load errors', () => {
    expect(loadErrorText({ name: 'PasswordException' })).toMatch(/password/);
    expect(loadErrorText({ name: 'ResponseException', status: 404 })).toMatch(/no longer available/);
    expect(loadErrorText({ status: 401 })).toMatch(/session/);
    expect(loadErrorText(new Error('x'))).toMatch(/couldn’t be loaded/);
  });
});
