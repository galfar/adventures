/**
 * How the reader likes to read: text size, easy letters, and reading aloud. It belongs to the
 * reader and the device, not to a story, so there is one setting for all adventures.
 */
export const TEXT_SIZES = [100, 115, 130, 150] as const;

export interface ReadingSettings {
  /** Percent of the usual size. */
  size: number;
  /** Plain, widely spaced letters instead of the style's own. */
  easyFont: boolean;
  /** Read each new page aloud. */
  aloud: boolean;
}

const KEY = 'adventures.reading';

export function readReading(): ReadingSettings {
  let saved: Partial<ReadingSettings> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ReadingSettings> | null;
  } catch {
    // No storage, or something odd in it: the usual look.
  }
  return {
    size: TEXT_SIZES.find((size) => size === saved?.size) ?? 100,
    easyFont: saved?.easyFont === true,
    aloud: saved?.aloud === true,
  };
}

export function writeReading(settings: ReadingSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // It holds until the page is closed.
  }
}

/** Sizes in the styles are in `rem`, so the whole player grows with the root size. */
export function applyReading(settings: ReadingSettings): void {
  const root = document.documentElement;
  root.style.fontSize = settings.size === 100 ? '' : `${settings.size}%`;
  if (settings.easyFont) root.dataset.letters = 'easy';
  else delete root.dataset.letters;
}
