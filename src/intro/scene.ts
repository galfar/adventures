/**
 * What every scene of the animation has in common. All scenes are drawn on a stage of
 * fixed size; the page scales the stage to the screen.
 */

export const STAGE_WIDTH = 960;
export const STAGE_HEIGHT = 640;

export interface Scene {
  element: HTMLElement;
  /** Puts everything where it is at time `t` (seconds). */
  draw(t: number): void;
}

export interface Pose {
  x?: number;
  y?: number;
  scale?: number;
  /** Degrees. */
  turn?: number;
  opacity?: number;
}

/** Places an element. Something fully transparent is hidden, so it costs nothing to draw. */
export function pose(el: HTMLElement | SVGElement, { x = 0, y = 0, scale = 1, turn = 0, opacity = 1 }: Pose): void {
  el.style.transform = `translate(${x}px, ${y}px) rotate(${turn}deg) scale(${scale})`;
  el.style.opacity = String(opacity);
  // Never "visible": that would show (and paint) it inside a scene that is hidden.
  el.style.visibility = opacity <= 0 ? 'hidden' : 'inherit';
}

/** The pictures of the sample adventure are reused, so the animation shows the real thing. */
export const picture = (name: string) => `adventures/goblin-cave/images/${name}.svg`;
