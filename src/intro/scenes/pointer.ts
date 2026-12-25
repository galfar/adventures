import { h } from '../../shared/dom.ts';
import { pose, type Scene } from '../scene.ts';
import { AT } from '../script.ts';
import { along, during, linear, progress, type Stop } from '../timeline.ts';
import { BLOCK_FROM, BLOCK_TO, DROP, HANDLE } from './map.ts';

/** The mouse pointer that shows what the author and the player do. */

const PATH: Stop[] = [
  { t: 6, x: 420, y: 660 },
  { t: 6.5, x: 120, y: 340 },
  { t: 6.7, x: 120, y: 340 },
  { t: 7.2, x: 640, y: 170 },
  { t: AT.written, x: 640, y: 170 },
  { t: AT.picture - 0.2, x: 745, y: 390 },
  { t: AT.picture + 0.4, x: 745, y: 390 },
  { t: AT.pull - 0.1, ...HANDLE },
  { t: AT.pull, ...HANDLE },
  { t: AT.drop, ...DROP },
  { t: AT.drop + 0.8, x: 440, y: 400 },
  { t: AT.grab - 0.7, x: 440, y: 600 },
  { t: AT.grab - 0.1, x: BLOCK_FROM.x + 150, y: BLOCK_FROM.y + 44 },
  { t: AT.grab, x: BLOCK_FROM.x + 150, y: BLOCK_FROM.y + 44 },
  { t: AT.snap, x: BLOCK_TO.x + 150, y: BLOCK_TO.y + 44 },
  { t: AT.snap + 0.3, x: BLOCK_TO.x + 150, y: BLOCK_TO.y + 44 },
  { t: AT.snap + 1, x: 720, y: 460 },
  { t: AT.blocksOut + 0.1, x: 720, y: 460 },
  { t: AT.play - 0.15, x: 885, y: 32 },
  { t: AT.gameShows + 0.8, x: 885, y: 32 },
  { t: AT.choose - 0.3, x: 560, y: 510 },
  { t: AT.choose + 0.3, x: 560, y: 510 },
  { t: AT.roll1 - 0.2, x: 540, y: 582 },
];

const CLICKS = [6.6, 7.25, AT.picture, AT.pull, AT.grab, AT.play, AT.choose, AT.roll1, AT.roll2];

export function pointerScene(): Scene {
  const ring = h('div', { class: 'pointer-ring' });
  const arrow = h('div', { class: 'pointer-arrow' });
  const element = h('div', { class: 'scene pointer-scene' }, ring, arrow);
  return {
    element,
    draw(time) {
      const at = along(PATH, time);
      pose(arrow, { ...at, opacity: Math.max(during(time, 6, 13.9), during(time, 17.5, 28.8)) });
      const click = CLICKS.filter((moment) => moment <= time).at(-1);
      const age = click === undefined ? 1 : progress(time, click, click + 0.45, linear);
      const place = along(PATH, click ?? 0);
      pose(ring, { x: place.x - 30, y: place.y - 30, scale: 0.3 + age, opacity: age < 1 ? 1 - age : 0 });
    },
  };
}
