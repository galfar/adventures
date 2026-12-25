import type { Messages } from './i18n/en.ts';

/** When everything happens, in seconds. Scenes read their moments from here. */

export const END = 35;

export const AT = {
  bookOpens: 0.9,
  pageNumber: 3,
  pageFlies: 4.7,
  pageLands: 6,
  mapShows: 4.9,
  panelIn: 6.6,
  writing: 7.4,
  written: 9.2,
  picture: 9.8,
  pull: 11.1,
  drop: 12.2,
  label: 12.5,
  panelOut: 13.7,
  morePages: 14.3,
  blocksIn: 17.1,
  grab: 18.2,
  snap: 19.2,
  blocksOut: 21,
  play: 22,
  gameShows: 22.1,
  choose: 24.9,
  roll1: 26.1,
  hit1: 26.9,
  strikeBack: 27.5,
  roll2: 28.2,
  hit2: 29,
  crown: 30,
  endCard: 33,
} as const;

/** The sentence under the picture, from each moment on. */
export const CAPTIONS: readonly { t: number; key: keyof Messages }[] = [
  { t: 0, key: 'capBook' },
  { t: 4.8, key: 'capMap' },
  { t: 7.2, key: 'capWrite' },
  { t: 9.4, key: 'capPicture' },
  { t: 10.8, key: 'capChoice' },
  { t: 14, key: 'capMore' },
  { t: 17.2, key: 'capBlocks' },
  { t: 21.2, key: 'capPlay' },
  { t: 25.2, key: 'capFight' },
  { t: 30, key: 'capCrown' },
  { t: 33, key: 'capEnd' },
];

export function captionAt(t: number): keyof Messages {
  return (CAPTIONS.filter((caption) => caption.t <= t).at(-1) ?? CAPTIONS[0]!).key;
}
