import { h } from '../../shared/dom.ts';
import type { Translate } from '../i18n/index.ts';
import { picture, pose, type Scene } from '../scene.ts';
import { AT } from '../script.ts';
import { linear, mix, pop, progress } from '../timeline.ts';
import { FIRST_PAGE } from './map.ts';

/** An old gamebook opens; one of its pages flies out and becomes the first box on the map. */
export function bookScene(t: Translate): Scene {
  const number = h('b', { class: 'turn-to' }, '47');
  const rightPage = () => [
    h('p', { class: 'book-number' }, '12'),
    h('p', { class: 'book-first' }, t('bookText')),
    h('p', null, `${t('bookChoice1')} `, h('b', { class: 'turn-to' }, '47'), '.'),
    h('p', null, `${t('bookChoice2')} `, h('b', null, '8'), '.'),
  ];
  const right = h('div', { class: 'book-page book-right' }, rightPage());
  right.querySelector('.turn-to')!.replaceWith(number);
  const cover = h(
    'div',
    { class: 'book-cover' },
    h('div', { class: 'book-front' }, h('span', { class: 'book-ornament' }, '❖'), h('strong', null, t('bookTitle')), h('span', { class: 'book-ornament' }, '❖')),
    h('div', { class: 'book-page book-left' }, h('img', { src: picture('cave'), alt: '' }), h('p', { class: 'book-number' }, '11')),
  );
  const book = h('div', { class: 'book-volume' }, h('div', { class: 'book-back' }), right, cover);
  const sheet = h('div', { class: 'book-page book-sheet' }, h('div', { class: 'book-sheet-text' }, rightPage()), h('div', { class: 'book-sheet-name' }, t('pageCave')));
  const [sheetText, sheetName] = [sheet.firstElementChild as HTMLElement, sheet.lastElementChild as HTMLElement];
  const element = h('div', { class: 'scene book-scene' }, book, sheet);

  return {
    element,
    draw(time) {
      const open = progress(time, AT.bookOpens, AT.bookOpens + 1.3);
      const leaving = progress(time, AT.pageFlies, AT.pageFlies + 0.7);
      // Closed, only the right half is there: keep it in the middle of the stage.
      pose(book, {
        x: mix(-165, 0, open),
        y: mix(mix(60, 0, progress(time, 0, 0.8)), 90, leaving),
        scale: mix(1, 0.85, leaving),
        opacity: progress(time, 0, 0.5) * (1 - leaving),
      });
      cover.style.transform = `rotateY(${-180 * open}deg)`;
      const mark = progress(time, AT.pageNumber, AT.pageNumber + 0.4);
      number.style.backgroundSize = `${mark * 100}% 100%`;
      number.style.transform = `scale(${1 + 0.35 * mark * (1 - progress(time, AT.pageNumber + 0.4, AT.pageNumber + 0.8))})`;

      const fly = progress(time, AT.pageFlies, AT.pageLands);
      const turning = progress(time, AT.pageFlies, AT.pageLands, linear);
      pose(sheet, {
        x: mix(480, FIRST_PAGE.x, fly),
        // A little hop up on the way.
        y: mix(100, FIRST_PAGE.y, fly) - 70 * Math.sin(Math.PI * turning),
        turn: 14 * Math.sin(Math.PI * turning),
        opacity: time < AT.pageFlies ? 0 : 1 - progress(time, AT.pageLands, AT.pageLands + 0.25, pop),
      });
      sheet.style.width = `${mix(330, FIRST_PAGE.w, fly)}px`;
      sheet.style.height = `${mix(440, FIRST_PAGE.h, fly)}px`;
      sheet.style.borderRadius = `${mix(4, 12, fly)}px`;
      sheetText.style.opacity = String(1 - progress(turning, 0.1, 0.5));
      sheetName.style.opacity = String(progress(turning, 0.5, 0.9));
    },
  };
}
