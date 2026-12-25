import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cs } from '../src/intro/i18n/cs.ts';
import { en } from '../src/intro/i18n/en.ts';
import { AT, CAPTIONS, captionAt, END } from '../src/intro/script.ts';
import { along, during, pop, progress, typed } from '../src/intro/timeline.ts';

test('intro: helpers stand still outside their time', () => {
  assert.equal(progress(0, 1, 2), 0);
  assert.equal(progress(3, 1, 2), 1);
  assert.ok(Math.abs(progress(1, 1, 2, pop)) < 1e-9 && progress(2, 1, 2, pop) === 1);
  assert.deepEqual([during(0, 1, 3), during(2, 1, 3), during(4, 1, 3)], [0, 1, 0]);
  assert.deepEqual([typed('kůň', 0, 1, 2), typed('kůň', 1.4, 1, 2), typed('kůň', 9, 1, 2)], ['', 'k', 'kůň']);
  const path = [{ t: 1, x: 0, y: 10 }, { t: 3, x: 20, y: 30 }];
  const at = (t: number) => { const { x, y } = along(path, t); return [x, y]; };
  assert.deepEqual([at(0), at(2), at(5)], [[0, 10], [10, 20], [20, 30]]);
});

test('intro: captions come in order, fit the length, and exist in both languages', () => {
  const times = CAPTIONS.map((caption) => caption.t);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(times.every((t) => t < END) && Object.values(AT).every((t) => t < END));
  assert.equal(captionAt(0), 'capBook');
  assert.equal(captionAt(END), 'capEnd');
  for (const { key } of CAPTIONS) assert.ok(en[key] && cs[key]);
});

test('intro: the pictures it borrows from the sample adventure exist', () => {
  for (const scene of ['book', 'map', 'game']) {
    const source = readFileSync(new URL(`../src/intro/scenes/${scene}.ts`, import.meta.url), 'utf8');
    for (const [, name] of source.matchAll(/picture\('(\w+)'\)/g)) {
      assert.ok(existsSync(new URL(`../public/adventures/goblin-cave/images/${name}.svg`, import.meta.url)), name);
    }
  }
});
