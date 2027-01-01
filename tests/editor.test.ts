import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addAction, addCounter, addItem, addPage, deletePage, ensurePositions, moveAction, newStory, pageLabel, pageLinks, restorePage } from '../src/editor/ops.ts';
import { cs } from '../src/editor/i18n/cs.ts';
import { en } from '../src/editor/i18n/en.ts';
import { isHeroName } from '../src/shared/format/placeholders.ts';
import { Store } from '../src/editor/store.ts';
import type { EditorDoc } from '../src/shared/db.ts';
import { validateStory } from '../src/shared/format/validate.ts';

const newDoc = (): EditorDoc => ({ story: newStory('Test', 'en'), trash: [] });

test('a new story is valid apart from its single empty page leading nowhere', () => {
  assert.deepEqual(
    validateStory(newDoc().story).map((p) => p.code),
    ['deadEnd'],
  );
});

test('undo and redo walk through the changes', () => {
  const store = new Store({ n: 0 });
  let calls = 0;
  store.onChange = () => calls++;
  store.change((d) => void (d.n = 1));
  store.change((d) => void (d.n = 2));
  assert.equal(store.undo(), true);
  assert.equal(store.current.n, 1);
  assert.equal(store.redo(), true);
  assert.equal(store.current.n, 2);
  store.undo();
  store.change((d) => void (d.n = 5));
  assert.equal(store.canRedo, false, 'a new change forgets the redo steps');
  store.undo();
  store.undo();
  assert.equal(store.current.n, 0);
  assert.equal(store.undo(), false);
  assert.equal(calls, 8);
});

test('a change never modifies earlier versions', () => {
  const store = new Store({ list: [1] });
  const before = store.current;
  store.change((d) => d.list.push(2));
  assert.deepEqual(before.list, [1]);
  assert.deepEqual(store.current.list, [1, 2]);
});

test('typing in one field becomes one undo step, until a pause or another field', () => {
  const store = new Store({ a: '', b: '' });
  store.change((d) => void (d.a = 'h'), { merge: 'a' }, 1000);
  store.change((d) => void (d.a = 'he'), { merge: 'a' }, 1200);
  store.change((d) => void (d.a = 'hey'), { merge: 'a' }, 1400);
  assert.equal(store.past.length, 1);
  store.change((d) => void (d.a = 'hey!'), { merge: 'a' }, 9000);
  assert.equal(store.past.length, 2, 'a pause starts a new step');
  store.change((d) => void (d.b = 'x'), { merge: 'b' }, 9100);
  assert.equal(store.past.length, 3, 'another field starts a new step');
  store.undo();
  store.undo();
  assert.equal(store.current.a, 'hey');
  store.undo();
  assert.equal(store.current.a, '');
});

test('long continuous typing is split into several undo steps', () => {
  const store = new Store({ a: '' });
  for (let time = 0; time <= 20_000; time += 500) store.change((d) => void (d.a += 'x'), { merge: 'a' }, time);
  assert.ok(store.past.length >= 3);
});

test('a deleted page goes to the trash and can be put back with its links intact', () => {
  const doc = newDoc();
  const cave = addPage(doc, { x: 233, y: 148 });
  assert.deepEqual(cave.pos, { x: 240, y: 140 }, 'pages snap to the grid');
  const action = addAction(doc, 'start', cave.id)!;
  action.label = 'Enter the cave';

  assert.equal(deletePage(doc, cave.id, 123), true);
  assert.equal(doc.story.pages.length, 1);
  assert.deepEqual(doc.trash, [{ page: cave, deletedAt: 123 }]);
  assert.ok(validateStory(doc.story).some((p) => p.code === 'unknownPage'), 'the broken link is reported');

  assert.equal(restorePage(doc, 0)?.id, cave.id);
  assert.equal(doc.trash.length, 0);
  assert.equal(validateStory(doc.story).some((p) => p.code === 'unknownPage'), false);
});

test('the last page cannot be deleted, and deleting the start page picks a new start', () => {
  const doc = newDoc();
  assert.equal(deletePage(doc, 'start'), false);
  const other = addPage(doc, { x: 0, y: 200 });
  assert.equal(deletePage(doc, 'start'), true);
  assert.equal(doc.story.startPage, other.id);
});

test('a deleted start page becomes the start again, unless the author picked another', () => {
  const doc: EditorDoc = { story: newStory('T', 'en'), trash: [] };
  const second = addPage(doc, { x: 300, y: 0 }).id;
  const third = addPage(doc, { x: 600, y: 0 }).id;
  deletePage(doc, 'start');
  assert.equal(doc.story.startPage, second);
  restorePage(doc, 0);
  assert.equal(doc.story.startPage, 'start');
  deletePage(doc, 'start');
  doc.story.startPage = third;
  restorePage(doc, 0);
  assert.equal(doc.story.startPage, third);
});

test('choices can be reordered', () => {
  const doc = newDoc();
  const a = addAction(doc, 'start')!;
  const b = addAction(doc, 'start')!;
  assert.notEqual(a.id, b.id);
  moveAction(doc, 'start', b.id, -1);
  assert.deepEqual(
    doc.story.pages[0]!.actions.map((x) => x.id),
    [b.id, a.id],
  );
  moveAction(doc, 'start', b.id, -1);
  assert.equal(doc.story.pages[0]!.actions[0]!.id, b.id, 'moving past the end does nothing');
});

test('map arrows include choices, jumps inside effects and fight outcomes', () => {
  const links = pageLinks({
    id: 'a',
    text: '',
    actions: [
      { id: 'go', label: 'Go', target: 'b', when: { type: 'hasItem', item: 'key' } },
      { id: 'luck', label: 'Try', effects: [{ type: 'chance', percent: 50, then: [{ type: 'goto', page: 'c' }] }] },
    ],
    combat: { enemy: { name: 'Rat', hp: 1, attack: 1, defense: 0 }, onWin: { target: 'd' }, flee: { target: 'e' } },
  });
  assert.deepEqual(
    links.map((l) => `${l.kind}:${l.target}:${l.conditional}`),
    ['action:b:true', 'jump:c:true', 'win:d:false', 'flee:e:false'],
  );
});

test('pages without a position get one, and labels fall back to the text', () => {
  const doc = newDoc();
  doc.story.pages.push({ id: 'x', text: 'A dark  **cave**.', actions: [] });
  ensurePositions(doc.story);
  assert.ok(doc.story.pages.every((page) => page.pos));
  assert.equal(pageLabel(doc.story.pages[1]!, '?'), 'A dark cave.');
  assert.equal(pageLabel(doc.story.pages[0]!, 'Empty page'), 'Empty page');
});

test('a copied choice comes right after the original, with its rules and a new id', async () => {
  const { duplicateAction } = await import('../src/editor/ops.ts');
  const doc = newDoc();
  const page = doc.story.pages[0]!;
  const first = addAction(doc, page.id)!;
  first.label = 'Buy';
  first.effects = [{ type: 'changeCounter', counter: 'gold', by: -4 }];
  addAction(doc, page.id);
  const copy = duplicateAction(doc, page.id, first.id)!;
  assert.deepEqual(page.actions.map((a) => a.id), [first.id, copy.id, page.actions[2]!.id]);
  assert.notEqual(copy.id, first.id);
  assert.deepEqual(copy.effects, first.effects);
  copy.effects![0] = { type: 'message', text: 'changed' };
  assert.equal(first.effects[0]!.type, 'changeCounter', 'the copy does not share its rules with the original');
});

test('a copied page refers to itself and its own choices, and to other pages as before', async () => {
  const { duplicatePage } = await import('../src/editor/ops.ts');
  const doc = newDoc();
  const start = doc.story.pages[0]!;
  const other = addPage(doc, { x: 0, y: 300 });
  start.title = 'Chest';
  const open = addAction(doc, start.id)!;
  const pick = addAction(doc, start.id, other.id)!;
  open.when = { type: 'not', cond: { type: 'did', action: pick.id } };
  pick.effects = [{ type: 'goto', page: start.id }];
  start.extraTexts = [{ when: { type: 'won', page: start.id }, text: 'won' }];
  start.combat = { enemy: { name: 'x', hp: 1, attack: 1, defense: 1 }, onWin: { target: start.id } };

  const copy = duplicatePage(doc, start.id, (title) => `${title} (copy)`)!;
  assert.equal(copy.title, 'Chest (copy)');
  assert.notEqual(copy.id, start.id);
  const [copyOpen, copyPick] = copy.actions;
  assert.ok(copyOpen!.id !== open.id && copyPick!.id !== pick.id);
  assert.deepEqual(copyOpen!.when, { type: 'not', cond: { type: 'did', action: copyPick!.id } });
  assert.equal(copyPick!.target, other.id);
  assert.deepEqual(copyPick!.effects, [{ type: 'goto', page: copy.id }]);
  assert.deepEqual(copy.extraTexts![0]!.when, { type: 'won', page: copy.id });
  assert.equal(copy.combat!.onWin!.target, copy.id);
  assert.deepEqual(open.when, { type: 'not', cond: { type: 'did', action: pick.id } }, 'the original is untouched');
  assert.ok(copy.pos && (copy.pos.x !== start.pos!.x || copy.pos.y !== start.pos!.y));
});

test('pasted rules are added to what is there', async () => {
  const { combineRules, canPasteRules } = await import('../src/editor/ops.ts');
  const has = { type: 'hasItem', item: 'key' } as const;
  const did = { type: 'did', action: 'a' } as const;
  const say = { type: 'message', text: 'hi' } as const;
  const give = { type: 'giveItem', item: 'key' } as const;
  assert.deepEqual(combineRules({ when: has, effects: [say] }, { when: did, effects: [give] }, 'choice'), {
    when: { type: 'and', all: [has, did] },
    effects: [say, give],
  });
  assert.deepEqual(combineRules({}, { when: did, effects: [give] }, 'effects'), { effects: [give] });
  assert.deepEqual(combineRules({}, { when: did, effects: [give] }, 'condition'), { when: did });
  // "Go to page" ends the list, so pasted effects go before it.
  const jump = { type: 'goto', page: 'a' } as const;
  assert.deepEqual(combineRules({ effects: [say, jump] }, { effects: [give, { type: 'goto', page: 'b' }] }, 'effects'), { effects: [say, give, jump] });
  assert.equal(canPasteRules({ effects: [give] }, 'condition'), false);
  assert.equal(canPasteRules({ when: did }, 'effects'), false);
  assert.equal(canPasteRules({ when: did }, 'choice'), true);
});

test('the backup reminder counts work since the last backup, and "later" waits for more', async () => {
  const { afterBackup, afterWork, isOverdue, newBackupState, remindLater, shouldRemind, WORK_BEFORE_REMINDER } = await import('../src/editor/backup.ts');
  const work = (state: ReturnType<typeof newBackupState>, units: number) => {
    for (let i = 0; i < units; i++) state = afterWork(state);
    return state;
  };
  let state = work(newBackupState(), WORK_BEFORE_REMINDER - 1);
  assert.equal(shouldRemind(state), false);
  state = afterWork(state);
  assert.equal(shouldRemind(state), true);

  state = remindLater(state);
  assert.equal(shouldRemind(state), false);
  assert.equal(isOverdue(state), true, 'the project list still says so');
  assert.equal(shouldRemind(work(state, WORK_BEFORE_REMINDER)), true);

  state = afterBackup(1234);
  assert.equal(state.at, 1234);
  assert.equal(isOverdue(state), false);
  assert.equal(shouldRemind(work(state, WORK_BEFORE_REMINDER)), true);

  assert.equal(shouldRemind(newBackupState(20)), true, 'a project with a long past is reminded at once');
  assert.equal(isOverdue(undefined), false);
});

test('renaming a counter or an item changes the texts that show its number', async () => {
  const { isShownInTexts, renameInTexts } = await import('../src/editor/ops.ts');
  const story = newStory('T', 'en');
  const page = story.pages[0]!;
  page.text = '{Gold} and { gold } and {Golden}';
  page.actions = [{ id: 'a', label: 'Pay {Gold}', lockedHint: '{Gold}?', effects: [{ type: 'if', when: { type: 'and', all: [] }, then: [{ type: 'message', text: '{gold}!' }] }] }];
  const doc: EditorDoc = { story, trash: [{ page: { id: 'old', text: '{Gold}', actions: [] }, deletedAt: 1 }] };
  assert.equal(isShownInTexts(doc, 'GOLD'), true);
  assert.equal(isShownInTexts(doc, 'Silver'), false);
  renameInTexts(doc, 'Gold', 'Coins $1');
  assert.equal(page.text, '{Coins $1} and {Coins $1} and {Golden}');
  assert.deepEqual([page.actions[0]!.label, page.actions[0]!.lockedHint], ['Pay {Coins $1}', '{Coins $1}?']);
  assert.match(JSON.stringify(page.actions[0]!.effects), /\{Coins \$1\}!/);
  assert.equal(doc.trash[0]!.page.text, '{Coins $1}');
});

/** A story with an item and a counter used in every possible place. */
function searchable() {
  const story = newStory('T', 'cs');
  story.items = [
    { id: 'key', name: 'Klíč', description: 'Rezavý.' },
    { id: 'box', name: 'Truhla', use: { effects: [{ type: 'if', when: { type: 'hasItem', item: 'key' }, then: [{ type: 'message', text: 'Cvak!' }] }] } },
  ];
  story.counters = [{ id: 'gold', name: 'Zlato', start: 0 }];
  story.hero.items = [{ item: 'key' }];
  story.pages = [
    {
      id: 'a',
      title: 'Jeskyně',
      text: 'Je tu tma a někde kape voda. Na zemi leží starý rezavý KLÍČ od dveří, které tu nikde nejsou, a vedle něj ještě pár mincí ({Zlato}).',
      actions: [
        { id: 'take', label: 'Vzít ho', effects: [{ type: 'giveItem', item: 'key' }, { type: 'chance', percent: 50, then: [{ type: 'changeCounter', counter: 'gold', by: 1 }] }] },
        { id: 'open', label: 'Otevřít', when: { type: 'not', cond: { type: 'hasItem', item: 'key' } }, lockedHint: 'Máš {klíč} klíčů.', effects: [{ type: 'takeItem', item: 'key' }] },
      ],
      extraTexts: [{ when: { type: 'compare', left: 1, op: '<', right: { counter: 'gold' } }, text: 'Cinká to.' }],
      onEveryVisit: [{ type: 'setCounter', counter: 'gold', to: 0 }],
      combat: { enemy: { name: 'Krysa', hp: 1, attack: 0, defense: 0 }, onWin: { effects: [{ type: 'message', text: 'Krysa utekla.' }] } },
    },
  ];
  return story;
}

test('find ignores accents and capitals, and looks in every text', async () => {
  const { findText } = await import('../src/editor/find.ts');
  const story = searchable();
  const places = (query: string) => findText(story, query).map((hit) => hit.place);
  assert.deepEqual(places('klic'), ['text', 'locked', 'item']);
  assert.deepEqual(places('KRYSA'), ['enemy', 'afterWin']);
  assert.deepEqual(places('cvak'), ['itemUse']);
  assert.deepEqual(places('jeskyne'), ['title']);
  assert.deepEqual(places('zlato'), ['text', 'counter']);
  assert.deepEqual(places('  '), []);
  assert.deepEqual(places('drak'), []);
  const [hit] = findText(story, ' rezavy klic ');
  assert.equal(hit!.snippet!.match, 'rezavý KLÍČ');
  assert.ok(hit!.snippet!.before.startsWith('…') && hit!.snippet!.after.endsWith('…'));
  assert.equal(hit!.focus, 'text');
  // The same letters written as two characters each, and an emoji before the match.
  story.pages[0]!.text = '🗝️ ' + 'Žlutý klíč'.normalize('NFD');
  assert.equal(findText(story, 'zluty klic')[0]!.snippet!.match.normalize('NFC'), 'Žlutý klíč');
});

test('uses of an item or a counter are found wherever rules and texts can be', async () => {
  const { findUses } = await import('../src/editor/find.ts');
  const story = searchable();
  const uses = (kind: 'item' | 'counter', id: string) => findUses(story, { kind, id }).map((hit) => `${hit.place}:${hit.uses!.join('+')}`);
  assert.deepEqual(uses('item', 'key'), ['choiceRules:give', 'locked:show', 'choiceRules:ask+take', 'itemUse:ask', 'start:start']);
  assert.deepEqual(uses('counter', 'gold'), ['text:show', 'choiceRules:change', 'everyVisit:change', 'extraText:ask']);
  assert.deepEqual(uses('item', 'box'), []);
  // With professions the hero's own items are not used.
  story.professions = [{ id: 'p', name: 'P', stats: { hp: 1, attack: 1, defense: 1 }, choose: { count: 1, from: ['key'] } }];
  assert.deepEqual(uses('item', 'key').slice(-1), ['start:choose']);
});

/** Lets the robots play to the end and returns their report. */
async function robotReport(story: ReturnType<typeof newStory>) {
  const { RobotTest } = await import('../src/editor/robots.ts');
  const robots = new RobotTest(story, 1);
  while (robots.playNext());
  return robots.report();
}

test('robots report endings, deaths, fights and what nobody got to', async () => {
  const story = newStory('T', 'en');
  story.hero.stats = { hp: 10, attack: 2, defense: 2 };
  story.items = [{ id: 'key', name: 'Key' }];
  story.startPage = 'start';
  const enemy = (hp: number, attack: number) => ({ name: 'E', hp, attack, defense: 0 });
  story.pages = [
    {
      id: 'start',
      text: '',
      actions: [
        { id: 'win', label: '', target: 'mouse' },
        { id: 'die', label: '', target: 'dragon' },
        { id: 'stop', label: '', target: 'hole' },
        { id: 'loop', label: '', target: 'circle' },
        { id: 'locked', label: '', target: 'tower', when: { type: 'hasItem', item: 'key' } },
        { id: 'gone', label: '', target: 'missing' },
      ],
    },
    { id: 'mouse', text: '', actions: [], combat: { enemy: enemy(1, 0), onWin: { target: 'castle' } } },
    { id: 'dragon', text: '', actions: [{ id: 'after', label: '', target: 'castle' }], combat: { enemy: enemy(500, 9) } },
    { id: 'hole', text: '', actions: [] },
    { id: 'circle', text: '', actions: [{ id: 'round', label: '', target: 'circle' }] },
    { id: 'castle', text: '', actions: [], ending: 'victory' },
    { id: 'tower', text: '', actions: [{ id: 'up', label: '' }], ending: 'neutral' },
  ];
  const report = await robotReport(story);
  const [castle, tower] = report.endings;
  assert.deepEqual([castle!.pageId, tower!.pageId, tower!.count], ['castle', 'tower', 0]);
  assert.equal(castle!.count + report.deaths + report.stuck[0]!.count + report.lost[0]!.count, 500, 'every game ended somehow');
  // Four ways of the same chance (the missing page only sends the hero back to choose again).
  for (const count of [castle!.count, report.deaths, report.stuck[0]!.count, report.lost[0]!.count]) assert.ok(count > 85 && count < 165, String(count));
  assert.deepEqual(report.deathPages, [{ pageId: 'dragon', count: report.deaths }]);
  assert.deepEqual([...report.stuck, ...report.lost].map((entry) => entry.pageId), ['hole', 'circle']);
  assert.deepEqual(report.fights, [
    { pageId: 'dragon', fought: report.deaths, won: 0 },
    { pageId: 'mouse', fought: castle!.count, won: castle!.count },
  ]);
  assert.deepEqual(report.unseenPages, ['tower']);
  assert.deepEqual(report.unpickedChoices, [
    { pageId: 'start', actionId: 'locked' },
    { pageId: 'dragon', actionId: 'after' },
  ]);
});

test('robots: explorers find a rare path, and only players are counted', async () => {
  const story = newStory('T', 'en');
  // Ten right choices in a row: about one game in a million by chance.
  story.startPage = 'p0';
  story.pages = [
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `p${i}`,
      text: '',
      actions: [
        ...['x', 'y', 'z'].map((name) => ({ id: `${name}${i}`, label: '', target: 'end' })),
        { id: `go${i}`, label: '', target: i === 9 ? 'secret' : `p${i + 1}` },
      ],
    })),
    { id: 'secret', text: '', actions: [], ending: 'victory' as const },
    { id: 'end', text: '', actions: [], ending: 'defeat' as const },
  ];
  const report = await robotReport(story);
  assert.equal(report.games, 500);
  assert.equal(report.endings.reduce((sum, entry) => sum + entry.count, 0), 500);
  assert.deepEqual(report.unseenPages, []);
  assert.deepEqual(report.unpickedChoices, []);
});

test('robots finish the sample adventures and get everywhere', async () => {
  const { readFileSync } = await import('node:fs');
  for (const name of ['goblin-cave', 'jeskyne-goblinu', 'ztracena-stanice']) {
    const story = JSON.parse(readFileSync(new URL(`../public/adventures/${name}/story.json`, import.meta.url), 'utf8'));
    const report = await robotReport(story);
    assert.deepEqual([report.stuck, report.unseenPages, report.unpickedChoices], [[], [], []], name);
    assert.ok(report.endings[0]!.count > 0, name);
  }
});

test('new items and counters get their own ids and sensible defaults', () => {
  const doc = newDoc();
  const [key, rope] = [addItem(doc, 'Key'), addItem(doc, 'Rope')];
  assert.notEqual(key.id, rope.id);
  assert.deepEqual(doc.story.items.map((item) => item.name), ['Key', 'Rope']);
  const gold = addCounter(doc, 'Gold', 5);
  assert.deepEqual(gold, { id: gold.id, name: 'Gold', start: 5, min: 0, show: true });
  assert.equal(addCounter(doc, 'Temperature', -5).min, undefined);
});

test('find uses: a dice check asks about what it adds', async () => {
  const { findUses } = await import('../src/editor/find.ts');
  const { story } = newDoc();
  story.counters = [{ id: 'luck', name: 'Luck', start: 1 }];
  story.pages[0]!.onFirstVisit = [{ type: 'diceCheck', add: { counter: 'luck' }, need: 4, then: [] }];
  assert.deepEqual(findUses(story, { kind: 'counter', id: 'luck' }).map((hit) => [hit.place, hit.uses]), [['firstVisit', ['ask']]]);
});

test('a new shop finds its money, and its uses are found', async () => {
  const { addShop } = await import('../src/editor/ops.ts');
  const { findUses } = await import('../src/editor/find.ts');
  const doc = newDoc();
  addShop(doc, 'start', 'Gold');
  const { story } = doc;
  const gold = story.counters[0]!;
  assert.deepEqual([gold.name, gold.start, gold.icon], ['Gold', 10, '💰']);
  const page = story.pages[0]!;
  assert.deepEqual({ ...page.shop }, { counter: gold.id, goods: [] });

  const key = addItem(doc, 'Key');
  page.shop = { counter: gold.id, goods: [{ item: key.id, price: 5 }], wants: [{ item: key.id, price: 2 }] };
  assert.deepEqual(findUses(story, { kind: 'item', id: key.id }).map((hit) => [hit.place, hit.uses]), [['shop', ['buy', 'sell']]]);
  assert.deepEqual(findUses(story, { kind: 'counter', id: gold.id }).map((hit) => [hit.place, hit.uses]), [['shop', ['pay']]]);

  // The next shop uses the same money, even when it is not the first counter.
  story.counters.unshift({ id: 'score', name: 'Score', start: 0 });
  story.pages.push({ id: 'b', text: '', actions: [] });
  addShop(doc, 'b', 'Gold');
  assert.equal(story.pages[1]!.shop!.counter, gold.id);
});

test('robots buy the key that opens the only way on', async () => {
  const doc = newDoc();
  const key = addItem(doc, 'Key');
  const gold = addCounter(doc, 'Gold', 5);
  const [start] = doc.story.pages;
  start!.shop = { counter: gold.id, goods: [{ item: key.id, price: 5, stock: 1 }] };
  start!.actions = [{ id: 'door', label: '', target: 'end', when: { type: 'hasItem', item: key.id } }];
  doc.story.pages.push({ id: 'end', text: '', actions: [], ending: 'victory' });
  const report = await robotReport(doc.story);
  assert.deepEqual([report.stuck, report.endings[0]!.count], [[], report.games]);
});

test('the word the editor types for the hero\'s name works in every story', () => {
  const { story } = newDoc();
  for (const texts of [en, cs]) assert.ok(isHeroName(story, texts.nameWord), texts.nameWord);
  assert.notEqual(en.nameWord, cs.nameWord);
});
