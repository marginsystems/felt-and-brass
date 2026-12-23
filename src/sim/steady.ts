/**
 * Seconds since the last frame, never below 0 and at most `most`.
 * The first frame after a long load can carry a time stamp from before the load ended. Counted as
 * negative time, it threw the camera out of the room and the table stayed black until it crept back.
 */
export function frameSeconds(now: number, last: number | null, most = 0.05): number {
  if (last === null) return 0;
  return Math.min(most, Math.max(0, (now - last) / 1000));
}

/** Turns an angle toward another one the short way round, fast at first and settling at the end. */
export function turnToward(from: number, to: number, dt: number): number {
  const gap = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return Math.abs(gap) < 0.0004 ? to : from + gap * (1 - Math.exp(-dt * 13));
}
