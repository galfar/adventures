import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { endingsFound } from '../src/player/endings.ts';
import { newItems } from '../src/player/bag.ts';
import { pickVoice, spokenParts } from '../src/player/speech.ts';
import { Game } from '../src/shared/engine/game.ts';
import { pageNeeds } from '../src/shared/engine/needs.ts';
import { strike } from '../src/shared/engine/rules.ts';
import type { GameState } from '../src/shared/engine/state.ts';
import type { Page, Story } from '../src/shared/format/types.ts';
import { normalizeStory, validateStory } from '../src/shared/format/validate.ts';

function loadSample(name: string): Story {
  const url = new URL(`../public/adventures/${name}/story.json`, import.meta.url);
  return normalizeStory(JSON.parse(readFileSync(url, 'utf8')));
}

/** A tiny story for testing one thing at a time. */
function miniStory(pages: Page[], extra: Partial<Story> = {}): Story {
  return normalizeStory({
    id: 'mini',
    title: 'Mini',
    language: 'en',
    startPage: pages[0]!.id,
    hero: { stats: { hp: 10, attack: 3, defense: 1 } },
    items: [
      { id: 'key', name: 'Key' },
      { id: 'potion', name: 'Potion', use: { effects: [{ type: 'changeStat', stat: 'hp', by: 5 }] } },
      { id: 'sword', name: 'Sword', bonus: { attack: 2 } },
    ],
    counters: [{ id: 'gold', name: 'Gold', start: 3, min: 0 }],
    pages,
    ...extra,
  });
}

function fightToTheEnd(game: Game): 'win' | 'lose' {
  while (!game.state.combat!.outcome) game.fightRound();
  return game.state.combat!.outcome!;
}

test('sample stories have no problems', () => {
  for (const name of ['goblin-cave', 'jeskyne-goblinu', 'ztracena-stanice']) {
    assert.deepEqual(validateStory(loadSample(name)), [], name);
  }
});

test('validation reports broken links, dead ends and unreachable pages', () => {
  const story = miniStory([
    { id: 'a', text: '', actions: [{ id: 'go', label: 'Go', target: 'nowhere' }] },
    { id: 'b', text: '', actions: [] },
  ]);
  const codes = validateStory(story).map((p) => `${p.code}:${p.pageId}`);
  assert.deepEqual(codes.sort(), ['deadEnd:b', 'unknownPage:a', 'unreachablePage:b']);
});

test('validation follows items, and looks at a fight from the winner\'s side', () => {
  const story = miniStory(
    [
      { id: 'a', text: '', actions: [], combat: { enemy: { name: 'Rat', hp: 1, attack: 0, defense: 0 }, onLose: { target: 'end' } } },
      { id: 'end', text: '', actions: [], ending: 'neutral' },
      { id: 'moon', text: '', actions: [], ending: 'neutral' },
    ],
    {
      items: [
        { id: 'ring', name: 'Ring', use: { effects: [{ type: 'goto', page: 'moon' }] } },
        { id: 'map', name: 'Map', use: { effects: [{ type: 'if', when: { type: 'hasItem', item: 'gone' }, then: [{ type: 'goto', page: 'nowhere' }] }] } },
      ],
    },
  );
  const found = validateStory(story).map((p) => `${p.code}:${p.pageId ?? p.itemId}`);
  assert.deepEqual(found.sort(), ['deadEnd:a', 'unknownItem:map', 'unknownPage:map']);
});

test('a hand-written story with missing parts is repaired and can be played', () => {
  const story = normalizeStory({
    language: 5,
    hero: {},
    professions: [{ id: 'p' }],
    items: [null, { id: 'i', use: {} }],
    counters: [{ id: 'c' }],
    pages: [null, { actions: [{}, null], combat: {}, extraTexts: [{}] }],
  });
  assert.doesNotThrow(() => validateStory(story));
  const game = new Game(story);
  game.start({}, 1);
  assert.equal(game.view().status, 'combat');
  assert.equal(game.view().hero.hp, 20);
  fightToTheEnd(game);
});

test('a profession gives its stats, fixed items and the chosen items', () => {
  const game = new Game(loadSample('goblin-cave'));
  game.start({ profession: 'thief', items: ['torch', 'rope', 'potion', 'crown'] });
  const view = game.view();
  assert.equal(view.hero.profession?.id, 'thief');
  assert.equal(view.hero.maxHp, 16);
  assert.equal(view.hero.attack, 3, 'attack 2 + dagger');
  // Only two of the offered items may be picked, and nothing outside the offer.
  assert.deepEqual(Object.keys(game.state.items).sort(), ['dagger', 'rope', 'torch']);
  assert.equal(view.counters[0]!.value, 5);
});

test('actions move between pages and first-visit effects run only once', () => {
  const game = new Game(
    miniStory([
      { id: 'a', text: 'A', actions: [{ id: 'a-b', label: 'To B', target: 'b' }] },
      {
        id: 'b',
        text: 'B',
        onFirstVisit: [{ type: 'giveItem', item: 'key' }],
        onEveryVisit: [{ type: 'changeCounter', counter: 'gold', by: 1 }],
        actions: [{ id: 'b-a', label: 'To A', target: 'a' }],
      },
    ]),
  );
  game.start();
  assert.equal(game.act('a-b'), true);
  assert.equal(game.state.pageId, 'b');
  assert.deepEqual(game.view().notices, [
    { kind: 'itemGained', item: 'key', count: 1 },
    { kind: 'counterChanged', counter: 'gold', by: 1 },
  ]);
  game.act('b-a');
  game.act('a-b');
  assert.equal(game.state.items.key, 1);
  assert.equal(game.state.counters.gold, 5);
  assert.equal(game.act('nope'), false);
});

test('conditional actions are hidden or locked, and "once" actions disappear', () => {
  const game = new Game(
    miniStory([
      {
        id: 'a',
        text: 'A',
        extraTexts: [{ when: { type: 'did', action: 'take' }, text: 'The table is empty.' }],
        actions: [
          { id: 'take', label: 'Take key', once: true, effects: [{ type: 'giveItem', item: 'key' }] },
          { id: 'door', label: 'Open door', target: 'b', when: { type: 'hasItem', item: 'key' }, lockedHint: 'Locked.' },
          { id: 'secret', label: 'Secret', target: 'b', when: { type: 'compare', left: { counter: 'gold' }, op: '>', right: 99 } },
        ],
      },
      { id: 'b', text: 'B', actions: [], ending: 'victory' },
    ]),
  );
  game.start();
  assert.deepEqual(game.view().actions, [
    { id: 'take', label: 'Take key', enabled: true },
    { id: 'door', label: 'Open door', enabled: false, hint: 'Locked.' },
  ]);
  assert.equal(game.act('door'), false, 'a locked action cannot be used');
  game.act('take');
  assert.deepEqual(
    game.view().actions.map((a) => [a.id, a.enabled]),
    [['door', true]],
  );
  assert.deepEqual(game.view().texts, ['A', 'The table is empty.']);
  game.act('door');
  assert.equal(game.view().status, 'ending');
});

test('goto, if and chance effects choose the next page', () => {
  const game = new Game(
    miniStory([
      {
        id: 'a',
        text: 'A',
        actions: [
          {
            id: 'try',
            label: 'Try',
            target: 'a',
            effects: [
              { type: 'if', when: { type: 'hasItem', item: 'key' }, then: [{ type: 'goto', page: 'b' }] },
              { type: 'chance', percent: 100, then: [{ type: 'giveItem', item: 'key' }] },
              { type: 'chance', percent: 0, then: [{ type: 'goto', page: 'b' }] },
            ],
          },
        ],
      },
      { id: 'b', text: 'B', actions: [], ending: 'neutral' },
    ]),
  );
  game.start();
  game.act('try');
  assert.equal(game.state.pageId, 'a');
  game.act('try');
  assert.equal(game.state.pageId, 'b');
});

test('a choice that says something waits on its page before moving on', () => {
  const story = miniStory([
    {
      id: 'a',
      text: 'A',
      actions: [
        { id: 'sneak', label: 'Sneak', effects: [{ type: 'message', text: 'It works!' }, { type: 'giveItem', item: 'key' }, { type: 'goto', page: 'b' }] },
        { id: 'walk', label: 'Walk', target: 'b', effects: [{ type: 'giveItem', item: 'key' }] },
      ],
    },
    { id: 'b', text: 'B', onFirstVisit: [{ type: 'message', text: 'Welcome' }], actions: [], ending: 'victory' },
  ]);
  const game = new Game(story);
  game.start();
  game.act('sneak');
  let view = game.view();
  assert.equal(view.page.id, 'a', 'the result is shown where it happened');
  assert.equal(view.status, 'moving');
  assert.deepEqual(view.actions, []);
  assert.deepEqual(view.notices, [{ kind: 'message', text: 'It works!' }, { kind: 'itemGained', item: 'key', count: 1 }]);
  assert.equal(game.act('walk'), false, 'no other choice while waiting');
  assert.equal(game.useItem('potion'), false);

  // Waiting survives saving and loading.
  const continued = new Game(story);
  assert.equal(continued.restore(JSON.parse(JSON.stringify(game.state)) as GameState), true);
  assert.equal(continued.moveOn(), true);
  view = continued.view();
  assert.equal(view.page.id, 'b');
  assert.equal(view.status, 'ending');
  assert.deepEqual(view.notices, [{ kind: 'message', text: 'Welcome' }], 'old results are gone, the new page has its own');
  assert.equal(continued.moveOn(), false);

  // Without anything to read, a choice moves on at once.
  const quick = new Game(story);
  quick.start();
  quick.act('walk');
  assert.equal(quick.view().page.id, 'b');
});

test('a conversation stays on the page, with the picked choices as the hero\'s lines', () => {
  const story = miniStory([
    {
      id: 'a',
      text: 'A goblin',
      actions: [
        { id: 'who', label: 'Who are you?', once: true, effects: [{ type: 'message', text: 'Grub: I am Grub.' }] },
        { id: 'wait', label: 'Wait', effects: [{ type: 'message', text: 'Grub yawns.' }] },
        { id: 'pay', label: 'Pay', target: 'b', effects: [{ type: 'giveItem', item: 'key' }] },
      ],
    },
    { id: 'b', text: 'B', onFirstVisit: [{ type: 'message', text: 'Welcome' }], actions: [{ id: 'back', label: 'Back', target: 'a' }] },
  ]);
  const game = new Game(story);
  game.start();
  assert.deepEqual(game.view().log, []);
  game.act('who');
  game.act('wait');
  assert.deepEqual(game.view().log, [
    { choice: 'Who are you?', notices: [{ kind: 'message', text: 'Grub: I am Grub.' }] },
    { choice: 'Wait', notices: [{ kind: 'message', text: 'Grub yawns.' }] },
  ]);
  assert.deepEqual(game.view().notices, [{ kind: 'message', text: 'Grub yawns.' }], 'notices are only the last command');

  // Moving on: a fresh log, without the choice as a line (it was picked on another page).
  game.act('pay');
  assert.deepEqual(game.view().log, [
    { choice: undefined, notices: [{ kind: 'itemGained', item: 'key', count: 1 }, { kind: 'message', text: 'Welcome' }] },
  ]);
  game.act('back');
  assert.deepEqual(game.view().log, [], 'coming back starts empty');

  // A choice repeated forever cannot grow the log without end.
  for (let i = 0; i < 40; i++) game.act('wait');
  assert.equal(game.view().log.length, 30);

  // A save from before the log existed still shows its last notices.
  const old = JSON.parse(JSON.stringify(game.state)) as GameState;
  delete old.log;
  const continued = new Game(story);
  continued.restore(old);
  assert.deepEqual(continued.view().log, [{ notices: [{ kind: 'message', text: 'Grub yawns.' }] }]);
});

test('page needs list what a page asks about, without its own choices and fight', () => {
  const story = loadSample('goblin-cave');
  const shop = pageNeeds(story, 'shop');
  assert.deepEqual([...shop.counters], [['gold', 8]], 'the largest price, so every purchase can be tried');
  assert.deepEqual([...shop.did], [], 'its own conversation is played, not skipped');

  const tunnel = pageNeeds(story, 'tunnel');
  assert.deepEqual([...tunnel.did], ['cave-torch']);

  const custom = pageNeeds(
    miniStory([
      {
        id: 'a',
        text: 'A',
        combat: { enemy: { name: 'Rat', hp: 1, attack: 0, defense: 0 } },
        extraTexts: [{ when: { type: 'won', page: 'a' }, text: 'The rat is gone.' }],
        actions: [
          { id: 'x', label: 'X', when: { type: 'and', all: [{ type: 'hasItem', item: 'key', count: 2 }, { type: 'visited', page: 'b' }] } },
          { id: 'y', label: 'Y', when: { type: 'compare', left: 5, op: '<', right: { stat: 'attack' } } },
        ],
      },
      { id: 'b', text: 'B', actions: [] },
    ]),
    'a',
  );
  assert.deepEqual([...custom.items], [['key', 2]]);
  assert.deepEqual([...custom.visited], ['b']);
  assert.deepEqual([...custom.won], [], 'its own fight is tested by playing it');
  assert.deepEqual([...custom.stats], [['attack', 6]], '5 < attack needs attack 6');
});

test('play-testing: a test kit changes the start, test tools bend the rules', () => {
  const story = miniStory([
    { id: 'a', text: 'A', onFirstVisit: [{ type: 'if', when: { type: 'hasItem', item: 'key' }, then: [{ type: 'message', text: 'Key!' }] }], actions: [{ id: 'go', label: 'Go', target: 'b' }] },
    { id: 'b', text: 'B', combat: { enemy: { name: 'Rat', hp: 99, attack: 0, defense: 99 } }, actions: [{ id: 'back', label: 'Back', target: 'a' }] },
  ]);
  const game = new Game(story);
  game.start({}, 1, { items: { key: 2 }, stats: { hp: 50 }, won: ['b'], did: ['back'] });
  assert.equal(game.state.items.key, 2);
  assert.equal(game.state.stats.hp, 50);
  assert.equal(game.state.stats.maxHp, 50, 'the maximum grows with the hit points');
  assert.deepEqual(game.view().notices, [{ kind: 'message', text: 'Key!' }], 'the kit is there before the first page');

  assert.equal(game.testEffect({ type: 'takeItem', item: 'key', count: 2 }), true);
  assert.equal(game.state.items.key, undefined);
  game.state.won = {};
  game.testEffect({ type: 'goto', page: 'b' });
  assert.equal(game.view().status, 'combat');
  assert.equal(game.testWinFight(), true);
  game.finishCombat();
  assert.equal(game.view().status, 'playing');

  game.testEffect({ type: 'setStat', stat: 'hp', to: 0 });
  assert.equal(game.view().status, 'dead');
  game.testEffect({ type: 'setStat', stat: 'hp', to: 5 });
  assert.equal(game.view().status, 'playing', 'testing goes on after death');
});

test('a blow is roll + attack - defense, and a six always hurts', () => {
  assert.equal(strike(4, 3, 1).damage, 6);
  assert.equal(strike(2, 1, 9).damage, 0);
  assert.equal(strike(6, 0, 9).damage, 1);
});

const fightPages = (onLoseTarget?: string): Page[] => [
  {
    id: 'arena',
    text: 'Fight!',
    combat: {
      enemy: { name: 'Rat', hp: 6, attack: 1, defense: 0 },
      onWin: { effects: [{ type: 'giveItem', item: 'key' }] },
      onLose: onLoseTarget ? { target: onLoseTarget } : undefined,
      flee: { target: 'out', effects: [{ type: 'changeStat', stat: 'hp', by: -2 }] },
    },
    actions: [{ id: 'leave', label: 'Leave', target: 'out' }],
  },
  { id: 'out', text: 'Outside', actions: [{ id: 'back', label: 'Back', target: 'arena' }] },
];

test('winning a fight applies the outcome and the fight does not repeat', () => {
  const game = new Game(miniStory(fightPages()));
  game.start({}, 1);
  assert.equal(game.view().status, 'combat');
  assert.deepEqual(game.view().actions, [], 'no actions during a fight');
  assert.equal(game.act('leave'), false);
  assert.equal(fightToTheEnd(game), 'win');
  const last = game.state.combat!.last!;
  assert.equal(last.hero.damage, Math.max(0, last.hero.roll + 3 - 0));
  game.finishCombat();
  assert.equal(game.view().status, 'playing');
  assert.equal(game.state.items.key, 1);
  game.act('leave');
  game.act('back');
  assert.equal(game.view().status, 'playing', 'the rat stays defeated');
});

test('losing a fight ends the game, unless the author gave it a target', () => {
  const weak = { hero: { stats: { hp: 1, attack: 0, defense: 0 } } };
  const strongRat = (pages: Page[]) => {
    pages[0]!.combat!.enemy = { name: 'Rat', hp: 99, attack: 9, defense: 9 };
    return pages;
  };

  const deadly = new Game(miniStory(strongRat(fightPages()), weak));
  deadly.start({}, 1);
  assert.equal(fightToTheEnd(deadly), 'lose');
  deadly.finishCombat();
  assert.equal(deadly.view().status, 'dead');
  assert.equal(deadly.fightRound(), false);
  assert.equal(deadly.act('leave'), false);

  const merciful = new Game(miniStory(strongRat(fightPages('out')), weak));
  merciful.start({}, 1);
  assert.equal(fightToTheEnd(merciful), 'lose');
  merciful.finishCombat();
  assert.equal(merciful.state.pageId, 'out');
  assert.equal(merciful.state.stats.hp, 1);
  assert.equal(merciful.view().status, 'playing');
});

test('a "go to page" in the effects of a lost fight also saves the hero', () => {
  const pages = fightPages();
  pages[0]!.combat!.enemy = { name: 'Dragon', hp: 99, attack: 50, defense: 0 };
  pages[0]!.combat!.onLose = { effects: [{ type: 'takeItem', item: 'key' }, { type: 'goto', page: 'out' }] };
  const game = new Game(miniStory(pages));
  game.start({}, 1);
  assert.equal(fightToTheEnd(game), 'lose');
  game.finishCombat();
  assert.equal(game.state.pageId, 'out');
  assert.equal(game.state.stats.hp, 1);
  assert.equal(game.view().status, 'playing');
});

test('fleeing leaves the fight and applies its price', () => {
  const game = new Game(miniStory(fightPages()));
  game.start({}, 1);
  assert.equal(game.flee(), true);
  assert.equal(game.state.pageId, 'out');
  assert.equal(game.state.stats.hp, 8);
  game.act('back');
  assert.equal(game.view().status, 'combat', 'the rat is still there');
});

test('running away to a page that does not exist does not skip the fight', () => {
  const pages = fightPages();
  pages[0]!.combat!.flee = { target: 'gone' };
  const game = new Game(miniStory(pages));
  game.start({}, 1);
  game.flee();
  assert.equal(game.view().status, 'combat');
  assert.deepEqual(game.view().notices, [{ kind: 'brokenLink', target: 'gone' }]);
});

test('an item that kills the hero in a fight ends the fight too', () => {
  const poison = { id: 'poison', name: 'Poison', use: { effects: [{ type: 'setStat' as const, stat: 'hp' as const, to: 0 }] } };
  const game = new Game(miniStory(fightPages(), { items: [poison], hero: { stats: { hp: 10, attack: 3, defense: 1 }, items: [{ item: 'poison' }] } }));
  game.start({}, 1);
  game.useItem('poison');
  assert.equal(game.view().status, 'dead');
  assert.equal(game.view().combat, undefined);
});

test('usable items heal up to the maximum and are consumed; bonuses count', () => {
  const game = new Game(
    miniStory([
      {
        id: 'a',
        text: 'A',
        onFirstVisit: [
          { type: 'giveItem', item: 'potion', count: 2 },
          { type: 'giveItem', item: 'sword' },
          { type: 'changeStat', stat: 'hp', by: -3 },
        ],
        actions: [{ id: 'stay', label: 'Stay' }],
      },
    ]),
  );
  game.start();
  assert.equal(game.view().hero.attack, 5);
  assert.equal(game.useItem('potion'), true);
  assert.equal(game.state.stats.hp, 10, 'healing stops at the maximum');
  assert.equal(game.state.items.potion, 1);
  assert.equal(game.useItem('sword'), false, 'a sword is not usable');
  assert.equal(game.useItem('key'), false, 'the hero has no key');
});

test('dying outside a fight ends the game', () => {
  const game = new Game(
    miniStory([
      { id: 'a', text: 'A', actions: [{ id: 'trap', label: 'Trap', target: 'b', effects: [{ type: 'changeStat', stat: 'hp', by: -99 }] }] },
      { id: 'b', text: 'B', actions: [] },
    ]),
  );
  game.start();
  game.act('trap');
  assert.equal(game.view().status, 'dead');
  assert.equal(game.state.pageId, 'a');
});

test('a broken link keeps the hero in place and tells the player', () => {
  const game = new Game(miniStory([{ id: 'a', text: 'A', actions: [{ id: 'go', label: 'Go', target: 'missing' }] }]));
  game.start();
  game.act('go');
  assert.equal(game.state.pageId, 'a');
  assert.deepEqual(game.view().notices, [{ kind: 'brokenLink', target: 'missing' }]);
});

test('a saved game continues exactly where it stopped, including the dice', () => {
  const story = loadSample('goblin-cave');
  const play = (game: Game) => {
    game.act('forest-bushes');
    fightToTheEnd(game);
    // As saved: the order of the fields and empty ones do not matter.
    return JSON.parse(JSON.stringify(game.state)) as GameState;
  };
  const original = new Game(story);
  original.start({ profession: 'knight', items: ['torch'] }, 42);
  original.act('village-forest');
  const saved = JSON.parse(JSON.stringify(original.state)) as GameState;

  const continued = new Game(story);
  assert.equal(continued.restore(saved), true);
  assert.deepEqual(play(continued), play(original));

  const other = new Game(loadSample('ztracena-stanice'));
  assert.equal(other.restore(saved), false, 'a save from another story is refused');
});

test('after death the hero can go back to the last choice, with new dice', () => {
  const pages: Page[] = [
    {
      id: 'road',
      text: '',
      actions: [
        { id: 'rest', label: 'Rest', once: true, effects: [{ type: 'giveItem', item: 'potion' }] },
        { id: 'on', label: 'Go on', target: 'lair', effects: [{ type: 'changeCounter', counter: 'gold', by: -1 }, { type: 'message', text: 'Careful...' }] },
      ],
    },
    { id: 'lair', text: '', actions: [], combat: { enemy: { name: 'Dragon', hp: 99, attack: 9, defense: 0 } } },
  ];
  const die = (game: Game) => {
    game.act('on');
    game.moveOn();
    game.useItem('potion');
    fightToTheEnd(game);
    game.finishCombat();
  };
  const game = new Game(miniStory(pages));
  game.start({}, 1);
  assert.equal(game.goBack(), false, 'only the dead go back');
  game.act('rest');
  die(game);
  assert.equal(game.view().status, 'dead');
  assert.equal(game.view().canGoBack, true);
  const dice = game.state.rng;

  // The way back is part of the saved game.
  const saved = JSON.parse(JSON.stringify(game.state)) as GameState;
  const later = new Game(miniStory(pages));
  assert.equal(later.restore(saved), true);
  assert.equal(later.goBack(), true);
  assert.equal(later.view().status, 'playing');
  assert.equal(later.state.pageId, 'road');
  assert.equal(later.state.stats.hp, 10);
  assert.deepEqual(later.state.items, { potion: 1 });
  assert.equal(later.state.counters.gold, 3);
  assert.equal(later.state.visits.lair, undefined);
  assert.equal(later.state.rng, dice, 'the dice do not repeat');
  assert.deepEqual(later.view().actions.map((a) => a.id), ['on'], 'choices made earlier stay made');
  die(later);
  assert.equal(later.goBack(), true, 'going back works again and again');

  const hard = new Game(miniStory(pages, { checkpoints: false }));
  hard.start({}, 1);
  die(hard);
  assert.equal(hard.view().canGoBack, false);
  assert.equal(hard.goBack(), false);
});

test('going back is not offered without a choice before, or when its page was deleted', () => {
  const lair: Page = { id: 'lair', text: '', actions: [], combat: { enemy: { name: 'Dragon', hp: 99, attack: 50, defense: 0 } } };
  const atOnce = new Game(miniStory([lair]));
  atOnce.start({}, 1);
  fightToTheEnd(atOnce);
  atOnce.finishCombat();
  assert.equal(atOnce.view().canGoBack, false);

  const game = new Game(miniStory([{ id: 'road', text: '', actions: [{ id: 'on', label: 'On', target: 'lair' }] }, lair]));
  game.start({}, 1);
  game.act('on');
  fightToTheEnd(game);
  game.finishCombat();
  const changed = new Game(miniStory([lair]));
  assert.equal(changed.restore(JSON.parse(JSON.stringify(game.state)) as GameState), true);
  assert.equal(changed.view().status, 'dead');
  assert.equal(changed.view().canGoBack, false);
});

test('a counter added to the story after the save begins at its start value', () => {
  const pages: Page[] = [
    {
      id: 'a',
      text: '',
      extraTexts: [{ when: { type: 'compare', left: { counter: 'luck' }, op: '=', right: 5 }, text: 'Lucky' }],
      actions: [{ id: 'more', label: 'More', effects: [{ type: 'changeCounter', counter: 'luck', by: 1 }] }],
    },
  ];
  const before = new Game(miniStory(pages));
  before.start({}, 1);
  const after = new Game(miniStory(pages, { counters: [{ id: 'gold', name: 'Gold', start: 3 }, { id: 'luck', name: 'Luck', start: 5 }] }));
  assert.equal(after.restore(JSON.parse(JSON.stringify(before.state)) as GameState), true);
  assert.deepEqual(after.view().texts, ['', 'Lucky']);
  after.act('more');
  assert.equal(after.state.counters.luck, 6);
});

test('random play-throughs of the samples never crash or get stuck', () => {
  for (const name of ['goblin-cave', 'jeskyne-goblinu', 'ztracena-stanice']) {
    const story = loadSample(name);
    const endings = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const game = new Game(story);
      let random = seed;
      const pick = <T>(list: T[]): T => {
        random = (Math.imul(random, 1103515245) + 12345) & 0x7fffffff;
        // The low bits of this simple generator repeat quickly, so use the high ones.
        return list[(random >>> 16) % list.length]!;
      };
      const profession = story.professions.length > 0 ? pick(story.professions) : undefined;
      const kit = profession ?? story.hero;
      game.start({ profession: profession?.id, items: kit.choose?.from }, seed);
      let steps = 0;
      for (; steps < 2000; steps++) {
        const view = game.view();
        if (view.status === 'dead' || view.status === 'ending') {
          endings.add(view.status === 'dead' ? 'dead' : view.page.id);
          break;
        }
        assert.notEqual(view.status, 'deadEnd', `${name}: stuck on page ${view.page.id}`);
        if (view.status === 'moving') {
          game.moveOn();
        } else if (view.status === 'combat') {
          if (view.combat!.outcome) game.finishCombat();
          else if (view.combat!.canFlee && pick([0, 1, 2, 3, 4]) === 0) game.flee();
          else game.fightRound();
        } else {
          const usable = view.items.filter((item) => item.usable);
          if (usable.length > 0 && pick([0, 1, 2, 3, 4, 5]) === 0) game.useItem(pick(usable).def.id);
          else game.act(pick(view.actions.filter((a) => a.enabled)).id);
        }
      }
      assert.ok(steps < 2000, `${name}: play-through ${seed} did not finish`);
    }
    assert.ok(endings.size >= 2, `${name}: expected several endings, got ${[...endings].join(', ')}`);
  }
});

test('texts show numbers by name, as they are at that moment', () => {
  const game = new Game(
    miniStory(
      [
        {
          id: 'shop',
          text: 'You have {Gold} coins, { potion } potions, {hit points}/{Maximum hit points} and {Útok} attack. {Nonsense} {}',
          extraTexts: [{ when: { type: 'hasItem', item: 'potion' }, text: 'Potions: **{Potion}**' }],
          actions: [
            {
              id: 'buy',
              label: 'Buy ({gold} left)',
              effects: [
                { type: 'changeCounter', counter: 'gold', by: -1 },
                { type: 'giveItem', item: 'potion' },
                { type: 'message', text: 'Now you have {Gold}.' },
              ],
            },
            { id: 'castle', label: 'Castle', when: { type: 'compare', left: { counter: 'gold' }, op: '>', right: 99 }, lockedHint: 'You only have {Gold}.' },
          ],
        },
      ],
      { hero: { stats: { hp: 10, attack: 3, defense: 1 }, items: [{ item: 'sword' }] } },
    ),
  );
  game.start({}, 1);
  assert.deepEqual(game.view().texts, ['You have 3 coins, 0 potions, 10/10 and 5 attack. {Nonsense} {}']);
  assert.deepEqual(game.view().actions.map((a) => a.hint ?? a.label), ['Buy (3 left)', 'You only have 3.']);
  game.act('buy');
  game.act('buy');
  const view = game.view();
  assert.match(view.texts[0]!, /^You have 1 coins, 2 potions/);
  assert.equal(view.texts[1], 'Potions: **2**');
  const said = view.log.map((entry) => [entry.choice, entry.notices.flatMap((n) => (n.kind === 'message' ? [n.text] : []))[0]]);
  assert.deepEqual(said, [['Buy (3 left)', 'Now you have 2.'], ['Buy (2 left)', 'Now you have 1.']], 'the log keeps the old numbers');
});

test('a counter goes before an item or a stat of the same name, and unknown names are reported once', () => {
  const story = miniStory(
    [{ id: 'a', text: '{Attack} {Goldd} {Goldd} {toString}', actions: [{ id: 'x', label: 'X', effects: [{ type: 'chance', percent: 50, then: [{ type: 'message', text: '{Silver}' }] }] }], ending: 'neutral' }],
    { counters: [{ id: 'c', name: 'attack', start: 7 }], items: [{ id: 'i', name: 'Ring', use: { effects: [{ type: 'message', text: '{Rings}' }] } }] },
  );
  const game = new Game(story);
  game.start({}, 1);
  assert.equal(game.view().texts[0], '7 {Goldd} {Goldd} {toString}');
  const found = validateStory(story).map((p) => `${p.code}:${p.pageId ?? p.itemId}:${p.ref}`);
  assert.deepEqual(found.sort(), ['unknownValue:a:{Goldd}', 'unknownValue:a:{Silver}', 'unknownValue:a:{toString}', 'unknownValue:i:{Rings}']);
});

test('endings found: counted against the story as it is now', () => {
  const end = (id: string): Page => ({ id, text: '', actions: [], ending: 'neutral' });
  const story = miniStory([
    { id: 'a', text: '', actions: [{ id: 'l', label: 'L', target: 'left' }, { id: 'r', label: 'R', target: 'right' }] },
    end('left'),
    end('right'),
    end('island'),
  ]);
  assert.deepEqual(endingsFound(story, []), { found: 0, total: 2 }, 'nobody can get to the island');
  assert.deepEqual(endingsFound(story, ['left', 'deleted']), { found: 1, total: 2 });
  assert.deepEqual(endingsFound(story, ['left', 'right', 'island']), { found: 3, total: 3 }, 'reached before the story changed');
  assert.equal(endingsFound(miniStory([end('only')]), ['only']), undefined, 'one ending is nothing to collect');
});

test('journey: pages as they were read, with choices and fights, shortened by going back', () => {
  const story = miniStory([
    {
      id: 'inn',
      text: 'You have {Gold} coins.',
      extraTexts: [{ when: { type: 'hasItem', item: 'potion' }, text: 'It smells of mint.' }],
      actions: [
        { id: 'buy', label: 'Buy', effects: [{ type: 'changeCounter', counter: 'gold', by: -1 }, { type: 'giveItem', item: 'potion' }] },
        { id: 'go', label: 'Go ({Gold})', target: 'gate' },
        { id: 'trap', label: 'Trap', target: 'pit' },
      ],
    },
    // Only sends the hero on, so nobody ever reads it.
    { id: 'gate', text: 'Never seen', actions: [], onEveryVisit: [{ type: 'goto', page: 'rat' }] },
    { id: 'rat', text: 'A rat!', actions: [{ id: 'back', label: 'Back', target: 'inn' }], combat: { enemy: { name: 'Rat', hp: 1, attack: 0, defense: 0 } } },
    { id: 'pit', text: 'You fall.', actions: [], onEveryVisit: [{ type: 'changeStat', stat: 'hp', by: -999 }] },
  ]);
  const game = new Game(story);
  game.start({}, 1);
  game.act('buy');
  game.act('go');
  game.fightRound();
  game.finishCombat();
  game.act('back');
  const short = () => game.journey().map((entry) => [entry.page, Object.values(entry.texts).join(' '), entry.fight, entry.choice]);
  const before = [
    ['inn', 'You have 3 coins. It smells of mint.', undefined, 'Go (2)'],
    ['rat', 'A rat!', 'win', 'Back'],
    ['inn', 'You have 2 coins. It smells of mint.', undefined, undefined],
  ];
  assert.deepEqual(short(), before);
  assert.equal(game.journey()[0]!.log![0]!.choice, 'Buy');

  game.act('trap');
  assert.deepEqual(short().slice(2).map((entry) => [entry[0], entry[3]]), [['inn', 'Trap'], ['pit', undefined]]);
  // Saved and continued, then back to before the trap.
  const saved = JSON.parse(JSON.stringify(game.state));
  const again = new Game(story);
  assert.ok(again.restore(saved));
  assert.ok(again.goBack());
  assert.deepEqual(again.journey().map((entry) => [entry.page, entry.choice]), [['inn', 'Go (2)'], ['rat', 'Back'], ['inn', undefined]]);

  // A save from before the journey existed starts one on the current page.
  const old = JSON.parse(JSON.stringify(game.state));
  delete old.journey;
  delete old.checkpoint.journeyLength;
  assert.ok(again.restore(old));
  assert.deepEqual(again.journey().map((entry) => entry.page), ['pit']);
  assert.ok(again.goBack());
  assert.deepEqual(again.journey().map((entry) => entry.page), ['inn']);
});

test('journey: a very long game keeps only the last pages', () => {
  const game = new Game(miniStory([{ id: 'a', text: 'A', actions: [{ id: 'x', label: 'X', target: 'a' }] }]));
  game.start({}, 1);
  for (let i = 0; i < 500; i++) game.act('x');
  assert.ok(game.journey().length >= 200 && game.journey().length <= 201, String(game.journey().length));
});

test('reading aloud: what is read, and by which voice', () => {
  const game = new Game(
    miniStory([
      {
        id: 'a',
        title: '🐺 Wolf',
        text: 'It is **very** *big*.\n\nRun!',
        actions: [
          { id: 'talk', label: 'Talk', effects: [{ type: 'message', text: 'Grr 🐾' }] },
          { id: 'locked', label: 'Open', when: { type: 'hasItem', item: 'potion' }, lockedHint: 'Locked' },
        ],
      },
    ]),
  );
  game.start({}, 1);
  assert.deepEqual(spokenParts(game.view(), false), ['Wolf', 'It is very big.', 'Run!', 'Talk']);
  assert.deepEqual(spokenParts(game.view(), true), []);
  game.act('talk');
  assert.deepEqual(spokenParts(game.view(), true), ['Grr']);
  assert.deepEqual(spokenParts(game.view(), false), ['Wolf', 'It is very big.', 'Run!', 'Grr', 'Talk']);

  const voice = (lang: string, localService = true, isDefault = false) => ({ lang, localService, default: isDefault });
  const voices = [voice('en-US', true, true), voice('cs-CZ', false), voice('cs_CZ'), voice('en-GB')];
  assert.equal(pickVoice(voices, 'cs'), voices[2], 'a voice in the device first');
  assert.equal(pickVoice(voices, 'en-GB'), voices[3]);
  assert.equal(pickVoice(voices, 'en'), voices[0]);
  assert.equal(pickVoice(voices, 'de'), undefined, 'never a voice of another language');
});

test('the bag lights up only what has been added', () => {
  const bag = (items: Record<string, number>) => new Map(Object.entries(items));
  assert.deepEqual([...newItems(undefined, bag({ torch: 1 }))], []);
  assert.deepEqual([...newItems(bag({ torch: 1, potion: 1, key: 1 }), bag({ torch: 1, potion: 2, rope: 1 }))], ['potion', 'rope']);
});

test('dice checks: the sum decides, the roll is shown, and the hero waits to read it', () => {
  const story = miniStory([
    {
      id: 'a',
      text: 'A',
      actions: [
        {
          id: 'jump',
          label: 'Jump',
          effects: [
            { type: 'giveItem', item: 'sword' },
            { type: 'diceCheck', add: { stat: 'attack' }, need: 9, then: [{ type: 'goto', page: 'b' }], else: [{ type: 'changeStat', stat: 'hp', by: -1 }] },
          ],
        },
        { id: 'sure', label: 'Sure', effects: [{ type: 'diceCheck', need: 1, then: [{ type: 'goto', page: 'b' }] }] },
        { id: 'never', label: 'Never', effects: [{ type: 'diceCheck', add: { counter: 'gone' }, need: 7, then: [{ type: 'goto', page: 'b' }] }] },
      ],
    },
    { id: 'b', text: 'B', actions: [], ending: 'neutral' },
  ]);
  const rolls = new Set<number>();
  for (let seed = 0; seed < 60; seed++) {
    const game = new Game(story);
    game.start({}, seed);
    game.act('jump');
    const check = game.view().notices.find((n) => n.kind === 'diceCheck')!;
    rolls.add(check.roll);
    // Attack 3 and the sword's 2.
    assert.deepEqual(check, { kind: 'diceCheck', roll: check.roll, add: { stat: 'attack' }, bonus: 5, need: 9, success: check.roll >= 4 });
    assert.equal(game.view().status, check.success ? 'moving' : 'playing');
    assert.equal(game.state.stats.hp, check.success ? 10 : 9);
  }
  assert.deepEqual([...rolls].sort(), [1, 2, 3, 4, 5, 6]);

  const game = new Game(story);
  game.start();
  game.act('never');
  assert.equal(game.view().status, 'playing', 'without an "else" the hero stays');
  game.act('sure');
  assert.equal(game.view().page.id, 'a');
  game.moveOn();
  assert.equal(game.view().page.id, 'b');
  assert.deepEqual(validateStory(story).map((p) => [p.code, p.ref]), [['unknownCounter', 'gone']]);
});

test('shops: buying and selling for a counter, with stock and prices the hero must be able to pay', () => {
  const story = miniStory(
    [
      {
        id: 'shop',
        text: '',
        shop: {
          counter: 'gold',
          goods: [
            { item: 'sword', price: 3, stock: 1 },
            { item: 'potion', price: 2 },
            { item: 'potion', price: 0 },
            { item: 'gone', price: 0 },
          ],
          wants: [{ item: 'key', price: 4 }],
        },
        actions: [
          { id: 'fight', label: 'Fight', when: { type: 'hasItem', item: 'sword' }, target: 'end' },
          { id: 'wait', label: 'Wait', effects: [{ type: 'message', text: 'Bye' }], target: 'end' },
        ],
      },
      { id: 'end', text: '', actions: [], ending: 'victory', shop: { counter: 'gold', goods: [{ item: 'potion', price: 0 }] } },
    ],
    { hero: { stats: { hp: 10, attack: 3, defense: 1 }, items: [{ item: 'key' }] } },
  );
  assert.deepEqual(validateStory(story).map((p) => p.code), ['unknownItem']);
  const game = new Game(story);
  game.start({}, 1);
  const shelf = () => game.view().shop!.goods.map((o) => [o.def.id, o.price, o.enabled, o.left, o.missing]);
  assert.deepEqual(shelf(), [['sword', 3, true, 1, undefined], ['potion', 2, true, undefined, undefined]]);

  assert.equal(game.buy('sword'), true);
  assert.deepEqual([game.state.counters.gold, game.view().hero.attack], [0, 5]);
  assert.deepEqual(game.view().notices, [{ kind: 'bought', item: 'sword', counter: 'gold', price: 3 }]);
  assert.deepEqual(shelf(), [['sword', 3, false, 0, 3], ['potion', 2, false, undefined, 2]]);
  assert.equal(game.buy('potion'), false, 'no money');

  assert.equal(game.sell('key'), true);
  assert.deepEqual(game.view().shop!.wants, [], 'the only key is sold');
  assert.equal(game.sell('key'), false);
  assert.equal(game.state.counters.gold, 4);
  assert.equal(game.buy('sword'), false, 'sold out');
  assert.equal(game.sell('sword'), false, 'the shop does not want it');

  // What was sold stays sold after a reload.
  const saved: GameState = JSON.parse(JSON.stringify(game.state));
  const later = new Game(story);
  assert.equal(later.restore(saved), true);
  assert.equal(later.view().shop!.goods[0]!.left, 0);

  game.act('wait');
  assert.equal(game.view().shop, undefined, 'closed while the result is read');
  assert.equal(game.buy('potion'), false);
  game.moveOn();
  assert.equal(game.view().shop, undefined, 'closed on an ending');
});

test('shops: buying can open the only way on; the money may have its own minimum', () => {
  const page: Page = {
    id: 'a',
    text: '',
    shop: { counter: 'gold', goods: [{ item: 'key', price: 2 }] },
    actions: [{ id: 'door', label: 'Door', when: { type: 'hasItem', item: 'key' }, target: 'a' }],
  };
  const game = new Game(miniStory([page]));
  game.start();
  assert.equal(game.view().status, 'playing');
  game.buy('key');
  assert.equal(game.view().actions[0]!.enabled, true);

  const poor = new Game(miniStory([page], { counters: [{ id: 'gold', name: 'Gold', start: 3, min: 2 }] }));
  poor.start();
  assert.equal(poor.view().shop!.goods[0]!.missing, 1);
  assert.equal(poor.view().status, 'deadEnd');

  const noWayOut = new Game(miniStory([{ ...page, actions: [] }]));
  noWayOut.start();
  assert.equal(noWayOut.view().status, 'deadEnd');

  const noMoney = miniStory([{ ...page, shop: { counter: 'shells', goods: [] } }]);
  assert.ok(validateStory(noMoney).some((p) => p.code === 'unknownCounter' && p.pageId === 'a'));
  const needs = pageNeeds(miniStory([{ ...page, shop: { counter: 'gold', goods: [{ item: 'key', price: 7 }], wants: [{ item: 'potion', price: 1 }] } }]), 'a');
  assert.deepEqual([needs.counters.get('gold'), needs.items.get('potion')], [7, 1]);
});

test('the hero has the name the player typed, in texts, choices, messages and the log', () => {
  const story = normalizeStory({
    id: 'named',
    heroName: { default: 'Robin' },
    items: [],
    counters: [],
    startPage: 'a',
    pages: [
      {
        id: 'a',
        text: '{Name}: "I am here." {jméno}, {HERO NAME} {Nobody}',
        actions: [{ id: 'hi', label: 'Say "{name}"', effects: [{ type: 'message', text: 'Hello, {Name}!' }] }],
      },
    ],
  });
  const game = new Game(story);
  game.start({ name: '  Lady   *Eve* {Gold}\n' });
  assert.equal(game.view().hero.name, 'Lady Eve Gold', 'nothing that would change the look of a text');
  assert.deepEqual(game.view().texts, ['Lady Eve Gold: "I am here." Lady Eve Gold, Lady Eve Gold {Nobody}']);
  game.act('hi');
  const entry = game.view().log.at(-1)!;
  assert.equal(entry.choice, 'Say "Lady Eve Gold"');
  assert.deepEqual(entry.notices, [{ kind: 'message', text: 'Hello, Lady Eve Gold!' }]);

  const saved = JSON.parse(JSON.stringify(game.state)) as GameState;
  const later = new Game(story);
  assert.ok(later.restore(saved));
  assert.equal(later.view().hero.name, 'Lady Eve Gold');

  game.start({ name: '   ' });
  assert.equal(game.view().hero.name, 'Robin', 'nothing typed');
  game.start({ name: '🐉'.repeat(50) });
  assert.equal([...game.view().hero.name!].length, 30, 'emoji are not cut in half');
});

test('a story that does not ask for a name has none; an old save gets the usual one', () => {
  const raw = { id: 'plain', items: [], counters: [], startPage: 'a', pages: [{ id: 'a', text: 'Hi, {Name}', actions: [] }] };
  const game = new Game(normalizeStory(structuredClone(raw)));
  game.start({ name: 'Eve' });
  assert.equal(game.view().hero.name, undefined);
  assert.equal(game.state.heroName, undefined);
  assert.deepEqual(game.view().texts, ['Hi, {Name}']);

  const asking = new Game(normalizeStory({ ...structuredClone(raw), heroName: { default: 'Robin' } }));
  assert.ok(asking.restore(JSON.parse(JSON.stringify(game.state)) as GameState));
  assert.deepEqual(asking.view().texts, ['Hi, Robin']);
});

test('a hint when a text shows the name and nobody asks for it; a counter called Name goes first', () => {
  const raw = { id: 'hints', items: [], counters: [], startPage: 'a', pages: [{ id: 'a', text: 'Hi, {Name}', ending: 'victory', actions: [] }] };
  const codes = (extra: object) => validateStory(normalizeStory({ ...structuredClone(raw), ...extra })).map((p) => p.code);
  assert.deepEqual(codes({}), ['nameNotAsked']);
  assert.deepEqual(codes({ heroName: { default: '' } }), []);
  // Written by hand and broken: still a story that asks.
  assert.deepEqual(normalizeStory({ ...structuredClone(raw), heroName: true }).heroName, { default: '' });

  const named = new Game(normalizeStory({ ...structuredClone(raw), heroName: { default: 'Robin' }, counters: [{ id: 'n', name: 'name', start: 7 }] }));
  named.start();
  assert.deepEqual(named.view().texts, ['Hi, 7']);
});
