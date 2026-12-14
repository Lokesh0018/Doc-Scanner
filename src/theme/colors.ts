/**
 * SHM brand colour tokens. Mirrors docs/DESIGN_SPEC.md v2 §2.
 * Contrast of every text/background pair is enforced by __tests__/theme.contrast.test.ts.
 *
 * `accent` (#087DBB) is for fills (buttons, active states, rings). Blue TEXT on light surfaces must use
 * `accentText` (#0670A8): #087DBB is only 4.23:1 on the canvas. `blueBright` (#1499D5) is for graphics
 * on light surfaces and text on navy only (3.2:1 on white).
 */
export const brand = {
  navy: '#071A35',
  blue: '#087DBB',
  blueBright: '#1499D5',
} as const;

export const paper = {
  canvas: '#F5F8FC',
  surface: '#FFFFFF',
  surfaceSunken: '#F1F5FA',
  border: '#E4E9F0',
  borderStrong: '#CDD5DF',
  textPrimary: '#101828',
  textSecondary: '#667085',
  textTertiary: '#667085',
  textDisabled: '#98A2B3',
  accent: brand.blue,
  accentPressed: '#066A9F',
  accentText: '#0670A8',
  accentSoft: '#E7F3FA',
  onAccent: '#FFFFFF',
  success: '#157347',
  successSoft: '#E8F5EE',
  warning: '#9A5B00',
  warningSoft: '#FDF3E3',
  danger: '#B42318',
  dangerSoft: '#FDECEA',
  /** Favourite star (graphic only, never text): ≥ 3:1 on surface, canvas and sunken. */
  star: '#B87400',
  scrim: 'rgba(7,26,53,0.48)',
  ripple: 'rgba(16,24,40,0.08)',
  snackbar: brand.navy,
  snackbarAction: brand.blueBright,
} as const;

export const immersive = {
  bg: '#050E1C',
  surface: '#0B1729',
  surfaceRaised: '#14233A',
  border: '#1E2E47',
  text: '#F2F5F9',
  textSecondary: '#9AA6B8',
  detect: '#3FB2EA',
  detectFill: 'rgba(63,178,234,0.16)',
  detectWarn: '#F5B544',
  topScrim: 'rgba(5,14,28,0.55)',
  ripple: 'rgba(255,255,255,0.12)',
} as const;

export type PaperColors = typeof paper;
export type ImmersiveColors = typeof immersive;
