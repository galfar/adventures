import '../player/styles/theme-fantasy.css';
import './intro.css';
import { libraryLanguage, setLibraryLanguage } from '../player/i18n/index.ts';
import { h } from '../shared/dom.ts';
import { translator } from './i18n/index.ts';
import { STAGE_WIDTH } from './scene.ts';
import { bookScene } from './scenes/book.ts';
import { gameScene } from './scenes/game.ts';
import { mapScene } from './scenes/map.ts';
import { pointerScene } from './scenes/pointer.ts';
import { AT, captionAt, END } from './script.ts';

/**
 * The intro: a half-minute animation that shows what a gamebook is, how one is made in the
 * editor, and how it plays. `draw()` shows the moment `time`; everything else only moves
 * that number.
 */

const root = document.getElementById('app')!;
document.documentElement.dataset.theme = 'fantasy';

// Someone who asked their device for less movement starts the animation by hand.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let time = calm ? AT.pageNumber + 1 : 0;
let playing = !calm;
let language = libraryLanguage();
let draw = () => {};

function build(): void {
  const t = translator(language);
  document.documentElement.lang = language;
  document.title = t('title');

  const scenes = [mapScene(t), bookScene(t), gameScene(t), pointerScene()];
  // The picture is decoration; the caption tells the same story in words.
  const stage = h('div', { class: 'stage', 'aria-hidden': 'true' }, scenes.map((scene) => scene.element));
  const frame = h('div', { class: 'stage-frame', onclick: () => toggle() }, stage);
  const caption = h('p', { class: 'caption', 'aria-live': 'polite' });
  const button = h('button', { class: 'play-button', onclick: () => toggle() });
  const slider = h('input', { type: 'range', min: 0, max: END, step: 0.05, 'aria-label': t('time') });
  slider.addEventListener('input', () => {
    playing = false;
    time = Number(slider.value);
    draw();
  });
  const make = h('a', { class: 'link primary', href: 'editor.html' }, `✏️ ${t('makeOwn')}`);
  const sample = language === 'cs' ? 'goblinska-jeskyne' : 'goblin-cave';

  let shown = '';
  draw = () => {
    for (const scene of scenes) scene.draw(time);
    // Written only when it changes, or a screen reader would repeat it on every frame.
    const text = t(captionAt(time));
    if (text !== shown) caption.textContent = shown = text;
    slider.value = String(time);
    const label = t(playing ? 'pause' : time >= END ? 'replay' : 'play');
    if (button.title !== label) {
      button.title = label;
      button.setAttribute('aria-label', label);
      button.textContent = playing ? '⏸' : time >= END ? '↻' : '▶';
    }
    make.classList.toggle('invite', time >= AT.endCard);
  };

  root.replaceChildren(
    h(
      'main',
      { class: 'intro' },
      h(
        'header',
        null,
        h('h1', null, t('title')),
        h(
          'button',
          {
            class: 'link',
            lang: language === 'cs' ? 'en' : 'cs',
            onclick: () => {
              language = language === 'cs' ? 'en' : 'cs';
              setLibraryLanguage(language);
              build();
            },
          },
          `🌐 ${t('switchLanguage')}`,
        ),
      ),
      frame,
      caption,
      h('div', { class: 'controls' }, button, slider),
      h(
        'nav',
        null,
        make,
        h('a', { class: 'link', href: `index.html?story=adventures%2F${sample}%2F` }, `▶ ${t('playSample')}`),
        h('a', { class: 'link', href: 'index.html' }, t('allAdventures')),
      ),
    ),
  );
  resize.disconnect();
  resize.observe(frame);
  draw();
}

function toggle(): void {
  if (!playing && time >= END) time = 0;
  playing = !playing;
  draw();
}

/** The stage has a fixed size inside; it is scaled to the room it gets. */
const resize = new ResizeObserver(([entry]) => {
  const stage = entry!.target.firstElementChild as HTMLElement;
  stage.style.transform = `scale(${entry!.contentRect.width / STAGE_WIDTH})`;
});

let before = performance.now();
function tick(now: number): void {
  // After a pause of the whole tab, go on from the same moment instead of jumping ahead.
  const passed = Math.min(0.1, (now - before) / 1000);
  before = now;
  if (playing) {
    time = Math.min(END, time + passed);
    if (time >= END) playing = false;
    draw();
  }
  requestAnimationFrame(tick);
}

build();
requestAnimationFrame(tick);
