/**
 * Small helpers for an animation where every frame is calculated from the time alone:
 * the same time always gives the same picture. Pausing, dragging the time bar and
 * going back therefore need no extra code. No DOM here, so it can be tested on its own.
 */

export type Ease = (x: number) => number;

export const linear: Ease = (x) => x;
export const smooth: Ease = (x) => x * x * (3 - 2 * x);
/** Goes a little too far and settles, for things that pop up. */
export const pop: Ease = (x) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;

/** How far `t` is between two moments: 0 before, 1 after. */
export function progress(t: number, from: number, to: number, ease: Ease = smooth): number {
  return ease(Math.min(1, Math.max(0, (t - from) / (to - from))));
}

export const mix = (a: number, b: number, x: number): number => a + (b - a) * x;

/** 0 outside `from`..`to`, 1 inside, with a short fade at both ends. */
export function during(t: number, from: number, to: number, fade = 0.3): number {
  return progress(t, from, from + fade) * (1 - progress(t, to - fade, to));
}

/** The part of a text already typed. */
export function typed(text: string, t: number, from: number, to: number): string {
  const letters = [...text];
  return letters.slice(0, Math.round(letters.length * progress(t, from, to, linear))).join('');
}

export interface Stop {
  t: number;
  x: number;
  y: number;
}

/** Position on a path of stops; before the first and after the last it stands still. */
export function along(stops: readonly Stop[], t: number): { x: number; y: number } {
  const next = stops.findIndex((stop) => stop.t > t);
  if (next === 0) return stops[0]!;
  if (next < 0) return stops.at(-1)!;
  const [a, b] = [stops[next - 1]!, stops[next]!];
  const x = progress(t, a.t, b.t);
  return { x: mix(a.x, b.x, x), y: mix(a.y, b.y, x) };
}
