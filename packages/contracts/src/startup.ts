/** Minimum total splash time, measured from launch. Zero disables the extra wait. */
export const SPLASH_DURATION = {
  key: 'app.splashDurationSeconds',
  default: 3,
  min: 0,
  max: 10,
} as const;

export interface AppStartupResponse {
  splashDurationSeconds: number;
}

/** Storage and network reads can predate validation. Writes use the strict settings schema. */
export function readSplashDuration(value: unknown): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= SPLASH_DURATION.min &&
    value <= SPLASH_DURATION.max
    ? value
    : SPLASH_DURATION.default;
}
