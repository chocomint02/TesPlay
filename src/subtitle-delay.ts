// Subtitle timing adjustment. A positive delay shows each subtitle later than its
// file says; a negative delay shows it earlier. The bundled engine stays unmodified:
// the screen applies the delay when it chooses which cues to draw.
export const SUBTITLE_DELAY_LIMIT_SECONDS = 60;
export const SUBTITLE_DELAY_STEP_SECONDS = 0.5;

export function clampSubtitleDelay(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  const limited = Math.max(-SUBTITLE_DELAY_LIMIT_SECONDS, Math.min(SUBTITLE_DELAY_LIMIT_SECONDS, seconds));
  // Repeated half-second steps should not accumulate floating-point noise.
  return Math.round(limited * 10) / 10 || 0;
}

export function stepSubtitleDelay(current: number, direction: 1 | -1): number {
  return clampSubtitleDelay(current + direction * SUBTITLE_DELAY_STEP_SECONDS);
}

export function formatSubtitleDelay(seconds: number): string {
  const value = clampSubtitleDelay(seconds);
  if (value === 0) return 'In sync';
  return `${Math.abs(value).toFixed(1)} s ${value > 0 ? 'later' : 'earlier'}`;
}

// The media position at which to look up cues for a given playback position.
export function subtitleLookupPosition(positionSeconds: number, delaySeconds: number): number {
  return positionSeconds - clampSubtitleDelay(delaySeconds);
}
