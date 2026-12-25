import { h } from '../../shared/dom.ts';
import type { Messages } from '../i18n/en.ts';
import type { Translate } from '../i18n/index.ts';
import { picture, pose, type Scene } from '../scene.ts';
import { AT } from '../script.ts';
import { mix, pop, progress, typed } from '../timeline.ts';

/** The editor, simplified: pages on a map, the form of a page, and the rule blocks. */

const W = 170;
const H = 64;
export const FIRST_PAGE = { x: 30, y: 300, w: W, h: H };
/** The round button for pulling out an arrow, on the right edge of the first page. */
export const HANDLE = { x: FIRST_PAGE.x + W, y: FIRST_PAGE.y + H / 2 };
export const DROP = { x: 355, y: 212 };
/** Where the loose block starts and where it snaps in. */
export const BLOCK_FROM = { x: 120, y: 470 };
export const BLOCK_TO = { x: 530, y: 283 };

interface Node {
  name: keyof Messages;
  x: number;
  y: number;
  badge?: string;
  kind?: string;
  /** Which page leads here. */
  from?: number;
}

const NODES: Node[] = [
  { name: 'pageCave', x: FIRST_PAGE.x, y: FIRST_PAGE.y, badge: '🚩', kind: 'start' },
  { name: 'pageFork', x: DROP.x - W / 2, y: DROP.y - H / 2, from: 0 },
  { name: 'pageForest', x: 270, y: 450, from: 0 },
  { name: 'pageGoblin', x: 510, y: 100, badge: '⚔️', from: 1 },
  { name: 'pagePit', x: 510, y: 265, from: 1 },
  { name: 'pageWolf', x: 510, y: 450, badge: '⚔️', from: 2 },
  { name: 'pageCrown', x: 750, y: 100, badge: '🏆', kind: 'victory', from: 3 },
  { name: 'pageChest', x: 750, y: 265, badge: '🖼️', from: 4 },
  { name: 'pageCage', x: 750, y: 450, badge: '💀', kind: 'defeat', from: 5 },
];

const SVG = 'http://www.w3.org/2000/svg';

export function mapScene(t: Translate): Scene {
  const nodes = NODES.map((node) => h('div', { class: `map-node ${node.kind ?? ''}` }, node.badge && h('i', null, node.badge), t(node.name)));
  const handle = h('div', { class: 'map-handle' }, '➜');

  const arrows = document.createElementNS(SVG, 'svg');
  arrows.setAttribute('class', 'map-arrows');
  arrows.innerHTML = '<defs><marker id="intro-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z"/></marker></defs>';
  const lines = NODES.map(() => {
    const line = document.createElementNS(SVG, 'line');
    line.setAttribute('marker-end', 'url(#intro-arrow)');
    arrows.append(line);
    return line;
  });
  const label = h('div', { class: 'map-label' });

  const text = h('div', { class: 'form-text' });
  const cave = h('img', { src: picture('cave'), alt: '' });
  const choice = h('div', { class: 'form-choice' });
  const pictureButton = h('div', { class: 'form-picture' }, h('span', null, `🖼️ ${t('picture')}`), cave);
  const panel = h('div', { class: 'map-panel' }, h('small', null, t('whatHappens')), text, pictureButton, choice);

  const playButton = h('div', { class: 'map-play' }, `▶ ${t('playGame')}`);
  const bar = h('div', { class: 'map-bar' }, h('strong', null, `📖 ${t('bookTitle')}`), playButton);

  const lock = h('small', null, `🔒 ${t('locked')}`);
  const chip = h('div', { class: 'rule-choice' }, h('span', null, t('lightTorch')), lock);
  const root = h('div', { class: 'block block-root' }, h('span', null, t('onlyIf')), h('div', { class: 'block-slot' }));
  const question = h('div', { class: 'block block-question' }, t('has'), h('b', null, '1'), '×', h('b', null, `${t('torch')} ▾`));
  const shade = h('div', { class: 'rule-shade' });
  const rules = h('div', { class: 'scene' }, shade, chip, root, question);

  const element = h('div', { class: 'scene map-scene' }, arrows, nodes, label, handle, panel, bar, rules);

  /** When each page has appeared; the arrow to it is drawn just before. */
  const shownAt = (i: number) => (i === 0 ? AT.pageLands - 0.1 : i === 1 ? AT.drop : AT.morePages + (i - 2) * 0.32);

  return {
    element,
    draw(time) {
      pose(element, { opacity: progress(time, AT.mapShows, AT.mapShows + 0.7) });

      nodes.forEach((el, i) => {
        const { x, y } = NODES[i]!;
        const at = shownAt(i);
        const scale = i === 0 ? 1 : mix(0.4, 1, progress(time, at, at + 0.35, pop));
        pose(el, { x, y, scale, opacity: progress(time, at, at + 0.12) });
      });
      nodes[0]!.classList.toggle('selected', time > AT.panelIn - 0.2 && time < AT.panelOut);

      lines.forEach((line, i) => {
        const node = NODES[i]!;
        const from = node.from === undefined ? undefined : NODES[node.from]!;
        if (!from) return line.setAttribute('visibility', 'hidden');
        const start = { x: from.x + W, y: from.y + H / 2 };
        const end = { x: node.x - 4, y: node.y + H / 2 };
        // The first arrow follows the hand; the others grow by themselves.
        const grown = i === 1 ? progress(time, AT.pull, AT.drop) : progress(time, shownAt(i) - 0.2, shownAt(i) + 0.1);
        // While it is being pulled it ends under the pointer, then it sits on the box edge.
        const landed = i === 1 ? progress(time, AT.drop, AT.drop + 0.1) : 1;
        const tip = i === 1 ? { x: mix(DROP.x, end.x, landed), y: mix(DROP.y, end.y, landed) } : end;
        line.setAttribute('visibility', grown > 0.02 ? 'visible' : 'hidden');
        line.setAttribute('x1', String(start.x));
        line.setAttribute('y1', String(start.y));
        line.setAttribute('x2', String(mix(start.x, tip.x, grown)));
        line.setAttribute('y2', String(mix(start.y, tip.y, grown)));
      });
      const word = typed(t('goIn'), time, AT.label, AT.label + 0.7);
      label.textContent = word;
      pose(label, { x: 112, y: 226, opacity: word ? 1 : 0 });
      pose(handle, { x: HANDLE.x - 17, y: HANDLE.y - 17, opacity: progress(time, AT.panelIn, AT.panelIn + 0.2) * (1 - progress(time, AT.panelOut, AT.panelOut + 0.3)) });

      const panelIn = progress(time, AT.panelIn, AT.panelIn + 0.5) * (1 - progress(time, AT.panelOut, AT.panelOut + 0.5));
      pose(panel, { x: mix(960, 530, panelIn), y: 56, opacity: panelIn > 0 ? 1 : 0 });
      text.textContent = typed(t('caveText'), time, AT.writing, AT.written);
      text.classList.toggle('typing', time > AT.writing - 0.3 && time < AT.written + 0.3);
      const shown = progress(time, AT.picture, AT.picture + 0.4, pop);
      cave.style.transform = `scale(${mix(0.7, 1, shown)})`;
      cave.style.opacity = String(progress(time, AT.picture, AT.picture + 0.2));
      choice.textContent = `➜ ${word}`;
      choice.style.opacity = String(progress(time, AT.drop, AT.drop + 0.3));

      pose(rules, { opacity: progress(time, AT.blocksIn, AT.blocksIn + 0.4) * (1 - progress(time, AT.blocksOut, AT.blocksOut + 0.4)) });
      const carried = progress(time, AT.grab, AT.snap);
      const held = time > AT.grab && time < AT.snap;
      const click = progress(time, AT.snap, AT.snap + 0.12) * (1 - progress(time, AT.snap + 0.12, AT.snap + 0.4));
      pose(question, { x: mix(BLOCK_FROM.x, BLOCK_TO.x, carried), y: mix(BLOCK_FROM.y, BLOCK_TO.y, carried), scale: 1 + 0.07 * click });
      question.classList.toggle('held', held);
      root.classList.toggle('ready', held && carried > 0.7);
      const locked = progress(time, AT.snap + 0.3, AT.snap + 0.6);
      lock.style.opacity = String(locked);
      chip.style.setProperty('--dim', String(1 - 0.45 * locked));

      const pressed = progress(time, AT.play - 0.05, AT.play + 0.05) * (1 - progress(time, AT.play + 0.1, AT.play + 0.25));
      playButton.style.transform = `scale(${1 - 0.1 * pressed})`;
    },
  };
}
