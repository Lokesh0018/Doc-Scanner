import { immersive, paper } from '../src/theme';

/** WCAG 2.1 relative luminance / contrast ratio. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

const AA_TEXT = 4.5;

describe('design tokens meet WCAG AA', () => {
  it.each([
    ['textPrimary on canvas', paper.textPrimary, paper.canvas],
    ['textPrimary on surface', paper.textPrimary, paper.surface],
    ['textSecondary on canvas', paper.textSecondary, paper.canvas],
    ['textSecondary on surface', paper.textSecondary, paper.surface],
    ['textTertiary on canvas', paper.textTertiary, paper.canvas],
    ['textTertiary on surface', paper.textTertiary, paper.surface],
    ['textTertiary on sunken', paper.textTertiary, paper.surfaceSunken],
    ['textSecondary on sunken', paper.textSecondary, paper.surfaceSunken],
    ['onAccent on accent', paper.onAccent, paper.accent],
    ['onAccent on accentPressed', paper.onAccent, paper.accentPressed],
    ['accentText on canvas', paper.accentText, paper.canvas],
    ['accentText on surface', paper.accentText, paper.surface],
    ['accentText on accentSoft', paper.accentText, paper.accentSoft],
    ['onAccent on accent', paper.onAccent, paper.accent],
    ['snackbar action on navy', paper.snackbarAction, paper.snackbar],
    ['danger on surface', paper.danger, paper.surface],
    ['danger on dangerSoft', paper.danger, paper.dangerSoft],
    ['success on successSoft', paper.success, paper.successSoft],
    ['warning on warningSoft', paper.warning, paper.warningSoft],
    ['white on snackbar', '#FFFFFF', paper.snackbar],
    ['immersive text on bg', immersive.text, immersive.bg],
    ['immersive secondary on bg', immersive.textSecondary, immersive.bg],
    ['immersive secondary on surface', immersive.textSecondary, immersive.surface],
    ['immersive text on raised', immersive.text, immersive.surfaceRaised],
  ])('%s', (_label, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('the favourite star is visible on light surfaces (≥ 3:1 for graphics)', () => {
    expect(contrast(paper.star, paper.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(paper.star, paper.canvas)).toBeGreaterThanOrEqual(3);
    expect(contrast(paper.star, paper.surfaceSunken)).toBeGreaterThanOrEqual(3);
  });

  it('detection overlay is visible against the camera background (≥ 3:1 for graphics)', () => {
    expect(contrast(immersive.detect, immersive.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(immersive.detectWarn, immersive.bg)).toBeGreaterThanOrEqual(3);
  });
});
