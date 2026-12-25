import { h } from '../../shared/dom.ts';
import { strike } from '../../shared/engine/rules.ts';
import type { Translate } from '../i18n/index.ts';
import { picture, pose, type Scene } from '../scene.ts';
import { AT, END } from '../script.ts';
import { linear, mix, pop, progress } from '../timeline.ts';

/** The finished game in its real fantasy look: a choice, a fight with dice, the crown. */

const HERO = { hp: 20, attack: 3, defense: 2 };
const GOBLIN = { hp: 12, attack: 3, defense: 1 };
/** The dice are fixed, but the damage comes from the game's own rules. */
const FIRST = strike(4, HERO.attack, GOBLIN.defense);
const BACK = strike(3, GOBLIN.attack, HERO.defense);
const SECOND = strike(6, HERO.attack, GOBLIN.defense);

const SPARKS = 26;

export function gameScene(t: Translate): Scene {
  const bar = (kind: string) => {
    const fill = h('span');
    return { fill, element: h('span', { class: `game-bar ${kind}` }, fill) };
  };
  const hudBar = bar('hp');
  const hudNumber = h('span');
  const hud = h(
    'div',
    { class: 'game-hud' },
    h('span', null, '☰'),
    h('span', { class: 'game-stats' }, '❤️ ', hudBar.element, hudNumber, h('span', null, `⚔️ ${HERO.attack}`), h('span', null, `🛡️ ${HERO.defense}`)),
    h('span', null, '🔦 🎒'),
  );

  const lightTorch = h('div', { class: 'game-button' }, t('lightTorch'));
  const cave = h(
    'div',
    { class: 'page game-page' },
    h('img', { src: picture('cave'), alt: '' }),
    h('h2', null, t('pageCave')),
    h('p', null, t('caveText')),
    h('div', { class: 'game-choices' }, lightTorch, h('div', { class: 'game-button' }, t('inTheDark'))),
  );

  const heroBar = bar('hp');
  const goblinBar = bar('enemy');
  const heroNumber = h('small');
  const goblinNumber = h('small');
  const heroHurt = h('em', { class: 'game-hurt' }, `−${BACK.damage}`);
  const goblinHurt = h('em', { class: 'game-hurt' });
  const die = h('span', { class: 'game-die' });
  const sum = h('span');
  const roll = h('div', { class: 'game-button primary' }, `🎲 ${t('rollDice')}`);
  const beaten = h('strong', { class: 'game-beaten' }, t('goblinBeaten'));
  const goblinPicture = h('img', { src: picture('goblin'), alt: '' });
  const fight = h(
    'div',
    { class: 'page game-page game-fight' },
    goblinPicture,
    h(
      'div',
      { class: 'game-fighters' },
      h('div', null, h('b', null, t('you')), heroBar.element, heroNumber, heroHurt),
      h('span', null, '⚔️'),
      h('div', null, h('b', null, t('goblin')), goblinBar.element, goblinNumber, goblinHurt),
    ),
    h('div', { class: 'game-roll' }, die, sum),
    h('div', { class: 'game-choices' }, roll, beaten),
  );

  const crown = h('div', { class: 'game-crown' }, '👑');
  const win = h('div', { class: 'page game-page game-win' }, h('img', { src: picture('village'), alt: '' }), crown, h('h2', null, t('victory')), h('p', null, t('victoryText')));

  const sparks = Array.from({ length: SPARKS }, (_, i) => h('i', { class: 'game-spark' }, ['✦', '★', '✧'][i % 3]!));
  const endCard = h('div', { class: 'end-card' }, h('span', null, '📖'), h('strong', null, t('endTitle')));
  const element = h('div', { class: 'scene game-scene' }, hud, cave, fight, win, sparks, endCard);

  /** A page of the story: slides in from the right and leaves to the left. */
  const turnPage = (page: HTMLElement, time: number, from: number, to: number) => {
    const comes = progress(time, from, from + 0.45);
    const goes = progress(time, to, to + 0.45);
    pose(page, { x: 140 + mix(120, 0, comes) - 120 * goes, y: 74, opacity: comes * (1 - goes) });
  };
  const pressed = (time: number, at: number) => progress(time, at - 0.05, at + 0.05) * (1 - progress(time, at + 0.1, at + 0.3));

  return {
    element,
    draw(time) {
      // The game grows out of the Play button in the corner.
      const opens = progress(time, AT.gameShows, AT.gameShows + 0.7);
      pose(element, { x: mix(400, 0, opens), y: mix(-290, 0, opens), scale: mix(0.08, 1, opens), opacity: progress(time, AT.gameShows, AT.gameShows + 0.15) });

      const goblinHp = Math.max(0, GOBLIN.hp - FIRST.damage * progress(time, AT.hit1, AT.hit1 + 0.4) - SECOND.damage * progress(time, AT.hit2, AT.hit2 + 0.4));
      const heroHp = HERO.hp - BACK.damage * progress(time, AT.strikeBack, AT.strikeBack + 0.3);
      for (const { fill } of [hudBar, heroBar]) fill.style.width = `${(heroHp / HERO.hp) * 100}%`;
      goblinBar.fill.style.width = `${(goblinHp / GOBLIN.hp) * 100}%`;
      hudNumber.textContent = `${Math.round(heroHp)}/${HERO.hp}`;
      heroNumber.textContent = `❤️ ${Math.round(heroHp)}/${HERO.hp}`;
      goblinNumber.textContent = `❤️ ${Math.round(goblinHp)}/${GOBLIN.hp}`;

      turnPage(cave, time, AT.gameShows - 1, AT.choose + 0.2);
      lightTorch.style.transform = `scale(${1 - 0.04 * pressed(time, AT.choose)})`;
      lightTorch.classList.toggle('chosen', time >= AT.choose - 0.3);

      turnPage(fight, time, AT.choose + 0.35, AT.crown - 0.2);
      const second = time >= AT.roll2;
      const [blow, rollAt, hitAt] = second ? [SECOND, AT.roll2, AT.hit2] : [FIRST, AT.roll1, AT.hit1];
      const rolling = time >= rollAt && time < hitAt;
      // While it rolls, the die shows numbers in a fixed pattern that looks random.
      die.textContent = time < AT.roll1 ? '?' : rolling ? String(1 + ((Math.floor((time - rollAt) * 16) * 5 + 2) % 6)) : String(blow.roll);
      die.style.transform = rolling ? `translateY(${-26 * Math.abs(Math.sin((time - rollAt) * 9))}px) rotate(${(time - rollAt) * 720}deg)` : `scale(${1 + 0.25 * (1 - progress(time, hitAt, hitAt + 0.3)) * Number(time >= hitAt)})`;
      sum.textContent = time >= hitAt ? `+ ⚔️ ${blow.attack} − 🛡️ ${blow.defense} = ${blow.damage}` : '';
      const shake = (at: number) => 9 * Math.sin((time - at) * 45) * (1 - progress(time, at, at + 0.4)) * Number(time >= at);
      goblinPicture.style.transform = `translateX(${shake(AT.hit1) + shake(AT.hit2)}px)`;
      goblinPicture.style.filter = `grayscale(${progress(time, AT.hit2 + 0.1, AT.hit2 + 0.5)})`;
      const float = (el: HTMLElement, at: number) => pose(el, { y: -34 * progress(time, at, at + 0.8, linear), opacity: progress(time, at, at + 0.05) * (1 - progress(time, at + 0.4, at + 0.8)) });
      goblinHurt.textContent = `−${blow.damage}`;
      float(goblinHurt, hitAt);
      float(heroHurt, AT.strikeBack);
      roll.style.transform = `scale(${1 - 0.05 * (pressed(time, AT.roll1) + pressed(time, AT.roll2))})`;
      const over = progress(time, AT.hit2 + 0.2, AT.hit2 + 0.4);
      roll.style.opacity = String(1 - over);
      beaten.style.opacity = String(over);

      turnPage(win, time, AT.crown, END + 1);
      const rises = progress(time, AT.crown + 0.4, AT.crown + 1.1, pop);
      crown.style.transform = `translateY(${mix(90, 0, rises)}px) scale(${mix(0.3, 1, rises)}) rotate(${4 * Math.sin((time - AT.crown) * 3)}deg)`;
      crown.style.opacity = String(progress(time, AT.crown + 0.4, AT.crown + 0.6));
      sparks.forEach((spark, i) => {
        // Spread evenly around the crown, each with its own speed.
        const angle = i * 2.4;
        const life = progress(time, AT.crown + 0.7 + (i % 5) * 0.12, AT.crown + 2.4 + (i % 7) * 0.12, linear);
        const reach = (180 + (i % 6) * 45) * (1 - (1 - life) ** 2);
        pose(spark, { x: 465 + Math.cos(angle) * reach, y: 270 + Math.sin(angle) * reach * 0.75 + 90 * life * life, turn: life * 200, opacity: life > 0 && life < 1 ? 1 - life * life : 0 });
      });

      const ends = progress(time, AT.endCard, AT.endCard + 0.6);
      pose(endCard, { opacity: ends });
      endCard.lastElementChild!.setAttribute('style', `transform: scale(${mix(0.85, 1, progress(time, AT.endCard, AT.endCard + 0.7, pop))})`);
    },
  };
}
