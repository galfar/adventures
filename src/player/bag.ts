/**
 * The bag that stays in sight while reading: a panel beside the page when the window is wide
 * enough, otherwise a strip of items in the status bar. Like the reading settings, this belongs
 * to the reader and the device, so there is one choice for all adventures.
 */
export interface BagSettings {
  /** Beside the page. On at first: it only uses space that would be empty. */
  panel: boolean;
  /** Under the status bar. Off at first: on a phone it takes room from the story. */
  strip: boolean;
}

const KEY = 'adventures.bag';

/** The page (44) with the panel (16) and the gaps around them, in `rem`. */
const PANEL_FROM = 62;

/**
 * Whether the panel fits. Not a media query: there `rem` ignores the reader's text size,
 * and larger letters need a wider window.
 */
export function panelFits(): boolean {
  return window.innerWidth >= PANEL_FROM * parseFloat(getComputedStyle(document.documentElement).fontSize);
}

export function readBag(): BagSettings {
  let saved: Partial<BagSettings> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<BagSettings> | null;
  } catch {
    // No storage, or something odd in it: the usual look.
  }
  return { panel: saved?.panel !== false, strip: saved?.strip === true };
}

export function writeBag(settings: BagSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // It holds until the page is closed.
  }
}

/** Items there are more of than at the previous draw. Nothing is new when the game has just been opened. */
export function newItems(before: ReadonlyMap<string, number> | undefined, now: ReadonlyMap<string, number>): Set<string> {
  return new Set([...now].filter(([id, count]) => before !== undefined && count > (before.get(id) ?? 0)).map(([id]) => id));
}
