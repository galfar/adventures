import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addPage, deletePage, GRID, newStory, NODE_HEIGHT, NODE_WIDTH, pageLinks, restorePage } from '../src/editor/ops.ts';
import { ensureMap, tidyPages, tidyPositions } from '../src/editor/tidy.ts';
import type { Page, Story } from '../src/shared/format/types.ts';

/** A story from a list of arrows: `{ a: 'b c' }` means page a leads to pages b and c. */
function storyOf(arrows: Record<string, string>, start = Object.keys(arrows)[0]!): Story {
  const pages: Page[] = Object.entries(arrows).map(([id, targets]) => ({
    id,
    text: id,
    actions: targets
      .split(' ')
      .filter(Boolean)
      .map((target) => ({ id: `${id}-${target}`, label: target, target })),
  }));
  return { ...newStory('Test', 'en'), pages, startPage: start };
}

function checkApart(story: Story): void {
  const places = [...tidyPositions(story)];
  assert.equal(places.length, story.pages.length);
  for (const [i, [id, a]] of places.entries()) {
    assert.ok(Number.isInteger(a.x / GRID) && Number.isInteger(a.y / GRID), `${id} is on the grid`);
    for (const [other, b] of places.slice(i + 1)) {
      assert.ok(Math.abs(a.x - b.x) >= NODE_WIDTH + GRID || Math.abs(a.y - b.y) >= NODE_HEIGHT + GRID, `${id} touches ${other}`);
    }
  }
}

const rowOf = (story: Story) => {
  const places = tidyPositions(story);
  const top = places.get(story.startPage)!.y;
  return (id: string) => (places.get(id)!.y - top) / 220;
};

test('tidy up: pages go below the pages that lead to them, ways back do not count', () => {
  const row = rowOf(storyOf({ village: 'shop forest', shop: 'village', forest: 'cave village', cave: 'end forest', end: 'village' }));
  assert.deepEqual(['village', 'shop', 'forest', 'cave', 'end'].map(row), [0, 1, 1, 2, 3]);
});

test('tidy up: a page reached from several places goes below all of them', () => {
  const row = rowOf(storyOf({ a: 'b death', b: 'c death', c: 'death', death: '' }));
  assert.deepEqual(['a', 'b', 'c', 'death'].map(row), [0, 1, 2, 3]);
});

test('tidy up: choices keep their order from left to right', () => {
  const places = tidyPositions(storyOf({ start: 'left middle right', right: '', left: '', middle: '' }));
  assert.ok(places.get('left')!.x < places.get('middle')!.x && places.get('middle')!.x < places.get('right')!.x);
  assert.equal(places.get('middle')!.x, places.get('start')!.x, 'the page above stands in the middle');
});

test('tidy up: arrows do not cross when they do not have to', () => {
  const places = tidyPositions(storyOf({ s: 'a b', a: 'd', b: 'c', c: '', d: '' }));
  const side = (left: string, right: string) => Math.sign(places.get(left)!.x - places.get(right)!.x);
  assert.equal(side('a', 'b'), side('d', 'c'));
});

test('tidy up: a page nobody can get to stands above the page it leads to; loose pages come last', () => {
  const story = storyOf({ loose: '', s: 'a', a: 'b', b: '', draft: 'b', again: 's' }, 's');
  const row = rowOf(story);
  assert.equal(row('draft'), 1);
  assert.equal(row('again'), 0, 'nothing stands above the start');
  assert.ok(row('loose') > row('b'));
  checkApart(story);
});

test('tidy up: the start page stays where it is, and a second time changes nothing', () => {
  const story = storyOf({ a: 'b c', b: 'd', c: 'd', d: 'a' });
  story.pages[0]!.pos = { x: 400, y: -200 };
  assert.equal(tidyPages(story), true);
  assert.deepEqual(story.pages[0]!.pos, { x: 400, y: -200 });
  assert.equal(tidyPages(story), false);
});

test('tidy up: samples and odd stories come out without touching pages', () => {
  for (const name of ['goblin-cave', 'jeskyne-goblinu', 'ztracena-stanice']) {
    checkApart(JSON.parse(readFileSync(new URL(`../public/adventures/${name}/story.json`, import.meta.url), 'utf8')) as Story);
  }
  checkApart(storyOf({ alone: '' }));
  checkApart(storyOf({ self: 'self missing' }));
  checkApart(storyOf({ a: 'b', b: 'a' }, 'gone'));
  // Every page connected with every other one.
  const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
  checkApart(storyOf(Object.fromEntries(ids.map((id) => [id, ids.join(' ')]))));
  // A very long story.
  const long = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`p${i}`, i < 2999 ? `p${i + 1}` : '']));
  assert.equal(tidyPositions(storyOf(long)).size, 3000);
});

test('a story without a map gets one; a page without a place does not move the others', () => {
  const story = storyOf({ a: 'b c', b: '', c: '' });
  ensureMap(story);
  assert.equal(story.pages[1]!.pos!.y, story.pages[2]!.pos!.y);
  const before = structuredClone(story.pages[0]!.pos);
  delete story.pages[2]!.pos;
  ensureMap(story);
  assert.deepEqual(story.pages[0]!.pos, before);
  assert.ok(story.pages[2]!.pos);
});

test('a page put back from the trash does not land on another one', () => {
  const doc = { story: newStory('Test', 'en'), trash: [] };
  const page = addPage(doc, { x: 400, y: 0 });
  deletePage(doc, page.id);
  const other = addPage(doc, { x: 420, y: 20 });
  const back = restorePage(doc, 0)!;
  assert.notDeepEqual(back.pos, { x: 400, y: 0 });
  assert.ok(Math.abs(back.pos!.x - other.pos!.x) >= NODE_WIDTH + GRID || Math.abs(back.pos!.y - other.pos!.y) >= NODE_HEIGHT + GRID);
  assert.deepEqual(pageLinks(back), []);
});
