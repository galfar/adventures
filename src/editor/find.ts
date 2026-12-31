import { findValue, placeholderNames } from '../shared/format/placeholders.ts';
import type { Condition, CounterId, Effect, ItemId, Page, PageId, ProfessionId, Shop, StartingKit, Story, Value } from '../shared/format/types.ts';
import { forEachCondition, forEachEffect } from '../shared/format/validate.ts';

/**
 * Searching a story: for words the author typed, and for everything that uses one item or
 * counter. Plain functions without the screen; the dialogs are in `findDialog.ts`.
 */

/** Which part of a page (or of the story's lists) a hit is in. */
export type Place =
  | 'title'
  | 'text'
  | 'choice'
  | 'locked'
  | 'choiceRules'
  | 'extraText'
  | 'firstVisit'
  | 'everyVisit'
  | 'enemy'
  | 'afterWin'
  | 'afterLose'
  | 'afterFlee'
  | 'shop'
  | 'item'
  | 'itemUse'
  | 'counter'
  | 'profession'
  | 'start';

/** What is done with an item or a counter there. */
export type Use = 'give' | 'take' | 'ask' | 'change' | 'show' | 'start' | 'choose' | 'buy' | 'sell' | 'pay';

export interface Hit {
  place: Place;
  /** Where it is: a page, or an entry of one of the lists. None: the hero's start. */
  pageId?: PageId;
  itemId?: ItemId;
  counterId?: CounterId;
  professionId?: ProfessionId;
  /** The field to put the cursor in (a `data-key` of the page panel). */
  focus?: string;
  /** For rules of a choice: the choice's text. */
  choice?: string;
  /** A piece of the found text, with the found words in the middle. */
  snippet?: { before: string; match: string; after: string };
  /** For `findUses`. */
  uses?: Use[];
}

export interface Thing {
  kind: 'item' | 'counter';
  id: string;
}

type Where = Omit<Hit, 'snippet' | 'uses'>;

interface Visitor {
  text(text: string | undefined, where: Where): void;
  rule(when: Condition | undefined, effects: Effect[] | undefined, where: Where): void;
  shop?(shop: Shop, where: Where): void;
}

/** Calls the visitor for every text and every rule of the story, in reading order. */
function walk(story: Story, visitor: Visitor): void {
  for (const page of story.pages) walkPage(page, visitor);
  for (const item of story.items) {
    visitor.text(item.name, { place: 'item', itemId: item.id });
    visitor.text(item.description, { place: 'item', itemId: item.id });
    visitor.rule(undefined, item.use?.effects, { place: 'itemUse', itemId: item.id });
  }
  for (const counter of story.counters) visitor.text(counter.name, { place: 'counter', counterId: counter.id });
  for (const profession of story.professions) {
    visitor.text(profession.name, { place: 'profession', professionId: profession.id });
    visitor.text(profession.description, { place: 'profession', professionId: profession.id });
  }
}

function walkPage(page: Page, { text, rule, shop }: Visitor): void {
  const pageId = page.id;
  text(page.title, { place: 'title', pageId, focus: 'title' });
  text(page.text, { place: 'text', pageId, focus: 'text' });
  for (const action of page.actions) {
    const where = { pageId, focus: `action-label:${action.id}` };
    text(action.label, { ...where, place: 'choice' });
    text(action.lockedHint, { ...where, place: 'locked', choice: action.label });
    rule(action.when, action.effects, { ...where, place: 'choiceRules', choice: action.label });
  }
  rule(undefined, page.onFirstVisit, { place: 'firstVisit', pageId, focus: 'arrival:onFirstVisit' });
  rule(undefined, page.onEveryVisit, { place: 'everyVisit', pageId, focus: 'arrival:onEveryVisit' });
  (page.extraTexts ?? []).forEach((extra, index) => {
    const where = { place: 'extraText' as const, pageId, focus: `extra-text:${index}` };
    text(extra.text, where);
    rule(extra.when, undefined, where);
  });
  if (page.combat) {
    const where = { pageId, focus: 'enemy-name' };
    text(page.combat.enemy.name, { ...where, place: 'enemy' });
    rule(undefined, page.combat.onWin?.effects, { ...where, place: 'afterWin' });
    rule(undefined, page.combat.onLose?.effects, { ...where, place: 'afterLose' });
    rule(undefined, page.combat.flee?.effects, { ...where, place: 'afterFlee' });
  }
  if (page.shop) shop?.(page.shop, { place: 'shop', pageId, focus: 'shop-money' });
}

// ---- Words ----------------------------------------------------------------------------

/** How much of the text to show around the found words. */
const BEFORE = 30;
const AFTER = 60;

/**
 * Text without accents and capital letters ("Jeskyně" becomes "jeskyne"), so that it does
 * not matter how carefully the author types. `at` leads from each letter back to the original.
 */
function fold(text: string): { plain: string; at: number[] } {
  let plain = '';
  const at: number[] = [];
  let position = 0;
  for (const char of text) {
    const simple = /\s/.test(char) ? ' ' : char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    plain += simple;
    for (let i = 0; i < simple.length; i++) at.push(position);
    position += char.length;
  }
  at.push(position);
  return { plain, at };
}

function snippetOf(text: string, wanted: string): Hit['snippet'] {
  const { plain, at } = fold(text);
  const index = plain.indexOf(wanted);
  if (index < 0) return undefined;
  const start = at[index]!;
  const end = at[index + wanted.length]!;
  const from = start <= BEFORE ? 0 : start - BEFORE;
  const to = end + AFTER >= text.length ? text.length : end + AFTER;
  return {
    before: (from > 0 ? '…' : '') + text.slice(from, start),
    match: text.slice(start, end),
    after: text.slice(end, to) + (to < text.length ? '…' : ''),
  };
}

/** Every text that contains the words, also what "say" blocks say. One hit per text. */
export function findText(story: Story, query: string): Hit[] {
  const wanted = fold(query.trim()).plain;
  if (wanted === '') return [];
  const hits: Hit[] = [];
  const look = (text: string | undefined, where: Where) => {
    const snippet = text === undefined ? undefined : snippetOf(text, wanted);
    if (snippet) hits.push({ ...where, snippet });
  };
  walk(story, {
    text: look,
    rule: (_when, effects, where) =>
      forEachEffect(effects, (effect) => {
        if (effect.type === 'message') look(effect.text, where);
      }),
  });
  return hits;
}

// ---- Uses of a thing ------------------------------------------------------------------

/** Everything that gives, takes, changes, shows or asks about one item or counter. */
export function findUses(story: Story, thing: Thing): Hit[] {
  const hits: Hit[] = [];
  const add = (where: Where, uses: Set<Use>) => {
    if (uses.size > 0) hits.push({ ...where, uses: [...uses] });
  };
  const isIt = (value: Value | undefined) =>
    typeof value === 'object' && (thing.kind === 'item' ? 'itemCount' in value && value.itemCount === thing.id : 'counter' in value && value.counter === thing.id);
  const isItem = (id: ItemId) => thing.kind === 'item' && id === thing.id;
  const isCounter = (id: CounterId) => thing.kind === 'counter' && id === thing.id;
  const shows = (text: string) => placeholderNames(text).some((name) => isIt(findValue(story, name)));

  walk(story, {
    text: (text, where) => {
      // Names and descriptions in the lists do not show numbers, only pages do.
      if (text !== undefined && where.pageId !== undefined && where.place !== 'title' && where.place !== 'enemy' && shows(text)) add(where, new Set(['show']));
    },
    rule: (when, effects, where) => {
      const uses = new Set<Use>();
      const ask = (root: Condition | undefined) =>
        forEachCondition(root, (cond) => {
          if (cond.type === 'hasItem' ? isItem(cond.item) : cond.type === 'compare' && (isIt(cond.left) || isIt(cond.right))) uses.add('ask');
        });
      ask(when);
      forEachEffect(effects, (effect) => {
        if (effect.type === 'giveItem' && isItem(effect.item)) uses.add('give');
        else if (effect.type === 'takeItem' && isItem(effect.item)) uses.add('take');
        else if ((effect.type === 'changeCounter' || effect.type === 'setCounter') && isCounter(effect.counter)) uses.add('change');
        else if (effect.type === 'if') ask(effect.when);
        else if (effect.type === 'diceCheck' && isIt(effect.add)) uses.add('ask');
        else if (effect.type === 'message' && shows(effect.text)) uses.add('show');
      });
      add(where, uses);
    },
    shop: (shop, where) => {
      const uses = new Set<Use>();
      if (shop.goods.some((offer) => isItem(offer.item))) uses.add('buy');
      if (shop.wants?.some((offer) => isItem(offer.item))) uses.add('sell');
      if (isCounter(shop.counter)) uses.add('pay');
      add(where, uses);
    },
  });

  const kit = (start: StartingKit, where: Where) => {
    const uses = new Set<Use>();
    if (start.items?.some((grant) => isItem(grant.item))) uses.add('start');
    if (start.choose?.from.some(isItem)) uses.add('choose');
    add(where, uses);
  };
  // With professions the plain hero is not used.
  if (story.professions.length === 0) kit(story.hero, { place: 'start' });
  for (const profession of story.professions) kit(profession, { place: 'start', professionId: profession.id });
  return hits;
}
