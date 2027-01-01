import { findValue, isHeroName, placeholderNames } from './placeholders.ts';
import type { Condition, Effect, ItemId, Outcome, Page, PageId, ShopOffer, StartingKit, Story, Value } from './types.ts';
import { FORMAT_VERSION } from './types.ts';

/**
 * A problem found in a story. Problems are data (a code plus the place), not text,
 * so that the editor can show them in the user's language and jump to the place.
 */
export interface Problem {
  /** `error`: the player cannot run the story. `warning`: playable, but probably a mistake. */
  level: 'error' | 'warning';
  code:
    | 'duplicateId'
    | 'missingStartPage'
    | 'unknownPage'
    | 'unknownItem'
    | 'unknownCounter'
    | 'unknownProfession'
    | 'unknownAction'
    | 'unknownValue'
    | 'nameNotAsked'
    | 'chooseTooMany'
    | 'emptyLabel'
    | 'unreachablePage'
    | 'deadEnd';
  pageId?: PageId;
  /** Set when the problem is in what an item does when used. */
  itemId?: ItemId;
  /** The id that is duplicated or not found; for `unknownValue` and `nameNotAsked` the text with its braces. */
  ref?: string;
}

/** A list from the file without entries that are not objects; an empty list when it is missing. */
function objects<T>(list: T[] | undefined): T[] {
  return Array.isArray(list) ? list.filter((entry) => typeof entry === 'object' && entry !== null) : [];
}

/** The three fighting numbers, with a default for each one that is missing or not a number. */
function repairStats(raw: unknown, defaults: { hp: number; attack: number; defense: number }): typeof defaults {
  const stats = (typeof raw === 'object' && raw !== null ? raw : {}) as typeof defaults;
  for (const key of ['hp', 'attack', 'defense'] as const) if (!Number.isFinite(stats[key])) stats[key] = defaults[key];
  return stats;
}

/** A shop's list with a usable price everywhere; a stock that is not a number means "no limit". */
function repairOffers(raw: ShopOffer[] | undefined): ShopOffer[] {
  const offers = objects(raw);
  for (const offer of offers) {
    offer.price = Number.isFinite(offer.price) ? Math.max(0, offer.price) : 0;
    if (!Number.isFinite(offer.stock)) delete offer.stock;
  }
  return offers;
}

/**
 * Turns parsed JSON into a Story with all required parts present, so that neither the
 * engine nor the editor has to check for them (files may be written by hand).
 * Throws only when the data is not a story at all.
 */
export function normalizeStory(raw: unknown): Story {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as Story).pages)) {
    throw new Error('Not an adventure story file.');
  }
  const story = raw as Story;
  if (typeof story.format === 'number' && story.format > FORMAT_VERSION) {
    throw new Error(`The story needs a newer player (format ${story.format}).`);
  }
  story.format ??= FORMAT_VERSION;
  story.id ??= 'story';
  story.title ??= '';
  if (typeof story.language !== 'string') story.language = 'en';
  const heroStats = { hp: 20, attack: 2, defense: 2 };
  story.hero ??= { stats: heroStats };
  story.hero.stats = repairStats(story.hero.stats, heroStats);
  if (story.heroName !== undefined) {
    const usual: unknown = story.heroName?.default;
    story.heroName = { default: typeof usual === 'string' ? usual : '' };
  }
  story.professions = objects(story.professions);
  for (const profession of story.professions) {
    profession.name ??= '';
    profession.stats = repairStats(profession.stats, story.hero.stats);
  }
  story.items = objects(story.items);
  for (const item of story.items) {
    item.name ??= '';
    if (item.use) item.use.effects ??= [];
  }
  story.counters = objects(story.counters);
  for (const counter of story.counters) {
    counter.name ??= '';
    if (!Number.isFinite(counter.start)) counter.start = 0;
  }
  story.pages = objects(story.pages);
  story.pages.forEach((page, index) => {
    page.id ??= `page_${index + 1}`;
    page.text ??= '';
    page.actions = objects(page.actions);
    page.actions.forEach((action, n) => {
      action.id ??= `${page.id}_choice_${n + 1}`;
      action.label ??= '';
    });
    for (const extra of page.extraTexts ?? []) extra.text ??= '';
    if (page.combat) {
      const enemy = (page.combat.enemy ??= { name: '', hp: 8, attack: 2, defense: 1 });
      enemy.name ??= '';
      repairStats(enemy, { hp: 8, attack: 2, defense: 1 });
    }
    if (page.shop) {
      page.shop.goods = repairOffers(page.shop.goods);
      if (page.shop.wants) page.shop.wants = repairOffers(page.shop.wants);
    }
  });
  story.startPage ??= story.pages[0]?.id ?? '';
  return story;
}

/** Calls `visit` for every effect in the list, including the ones nested in if/chance/diceCheck. */
export function forEachEffect(effects: Effect[] | undefined, visit: (effect: Effect) => void): void {
  for (const effect of effects ?? []) {
    visit(effect);
    if (effect.type === 'if' || effect.type === 'chance' || effect.type === 'diceCheck') {
      forEachEffect(effect.then, visit);
      forEachEffect(effect.else, visit);
    }
  }
}

/** Calls `visit` for the condition and every condition nested in it. */
export function forEachCondition(cond: Condition | undefined, visit: (cond: Condition) => void): void {
  if (!cond) return;
  visit(cond);
  if (cond.type === 'and') cond.all.forEach((c) => forEachCondition(c, visit));
  else if (cond.type === 'or') cond.any.forEach((c) => forEachCondition(c, visit));
  else if (cond.type === 'not') forEachCondition(cond.cond, visit);
}

/**
 * All effect lists and conditions of one page, with the pages they can lead to.
 * `waysOn` counts the ways on for a hero who won the page's fight (if it has one):
 * losing or running away does not help that hero.
 */
function pageParts(page: Page): { effects: Effect[]; conditions: Condition[]; targets: PageId[]; waysOn: number } {
  const effects: Effect[] = [];
  const conditions: Condition[] = [];
  const targets: PageId[] = [];
  const addEffects = (list: Effect[] | undefined) => {
    forEachEffect(list, (effect) => {
      effects.push(effect);
      if (effect.type === 'goto') targets.push(effect.page);
      if (effect.type === 'if') conditions.push(effect.when);
    });
  };
  addEffects(page.onFirstVisit);
  addEffects(page.onEveryVisit);
  for (const extra of page.extraTexts ?? []) conditions.push(extra.when);
  for (const action of page.actions) {
    if (action.when) conditions.push(action.when);
    if (action.target !== undefined) targets.push(action.target);
    addEffects(action.effects);
  }
  const addOutcome = (outcome: Outcome | undefined) => {
    if (outcome?.target !== undefined) targets.push(outcome.target);
    addEffects(outcome?.effects);
  };
  addOutcome(page.combat?.onWin);
  const waysOn = targets.length;
  addOutcome(page.combat?.onLose);
  addOutcome(page.combat?.flee);
  return { effects, conditions, targets, waysOn };
}

/** Checks a normalized story and returns everything that looks wrong. */
export function validateStory(story: Story): Problem[] {
  const problems: Problem[] = [];

  const idSet = (list: { id: string }[], pageOf?: (index: number) => PageId): Set<string> => {
    const seen = new Set<string>();
    list.forEach((entry, i) => {
      if (seen.has(entry.id)) problems.push({ level: 'error', code: 'duplicateId', ref: entry.id, pageId: pageOf?.(i) });
      seen.add(entry.id);
    });
    return seen;
  };
  const pageIds = idSet(story.pages);
  const itemIds = idSet(story.items);
  const counterIds = idSet(story.counters);
  const professionIds = idSet(story.professions);
  const actionOwners = story.pages.flatMap((page) => page.actions.map(() => page.id));
  const actionIds = idSet(
    story.pages.flatMap((page) => page.actions),
    (i) => actionOwners[i]!,
  );

  if (!pageIds.has(story.startPage)) {
    problems.push({ level: 'error', code: 'missingStartPage', ref: story.startPage });
  }

  /** Where a problem is: on a page, in an item, or (neither) in what the hero starts with. */
  type Place = { pageId?: PageId; itemId?: ItemId };
  const checkItem = (id: string, place: Place) => {
    if (!itemIds.has(id)) problems.push({ level: 'warning', code: 'unknownItem', ref: id, ...place });
  };
  const checkCounter = (id: string, place: Place) => {
    if (!counterIds.has(id)) problems.push({ level: 'warning', code: 'unknownCounter', ref: id, ...place });
  };
  const checkPage = (id: string, place: Place) => {
    if (!pageIds.has(id)) problems.push({ level: 'warning', code: 'unknownPage', ref: id, ...place });
  };
  const checkValue = (value: Value, place: Place) => {
    if (typeof value === 'number') return;
    if ('counter' in value) checkCounter(value.counter, place);
    if ('itemCount' in value) checkItem(value.itemCount, place);
  };
  const checkEffects = (effects: Effect[], place: Place) => {
    for (const effect of effects) {
      if (effect.type === 'giveItem' || effect.type === 'takeItem') checkItem(effect.item, place);
      if (effect.type === 'changeCounter' || effect.type === 'setCounter') checkCounter(effect.counter, place);
      if (effect.type === 'diceCheck' && effect.add) checkValue(effect.add, place);
    }
  };
  const checkTexts = (texts: (string | undefined)[], effects: Effect[], place: Place) => {
    const all = [...texts, ...effects.map((effect) => (effect.type === 'message' ? effect.text : undefined))];
    const names = all.flatMap((text) => (typeof text === 'string' ? placeholderNames(text) : []));
    for (const name of new Set(names)) {
      if (findValue(story, name)) continue;
      const isName = isHeroName(story, name);
      if (isName && story.heroName) continue;
      problems.push({ level: 'warning', code: isName ? 'nameNotAsked' : 'unknownValue', ref: `{${name}}`, ...place });
    }
  };
  const checkConditions = (conditions: Condition[], place: Place) => {
    for (const root of conditions) {
      forEachCondition(root, (cond) => {
        if (cond.type === 'hasItem') checkItem(cond.item, place);
        if (cond.type === 'compare') {
          checkValue(cond.left, place);
          checkValue(cond.right, place);
        }
        if (cond.type === 'visited' || cond.type === 'won') checkPage(cond.page, place);
        if (cond.type === 'did' && !actionIds.has(cond.action)) {
          problems.push({ level: 'warning', code: 'unknownAction', ref: cond.action, ...place });
        }
        if (cond.type === 'profession' && !professionIds.has(cond.profession)) {
          problems.push({ level: 'warning', code: 'unknownProfession', ref: cond.profession, ...place });
        }
      });
    }
  };

  const checkKit = (kit: StartingKit) => {
    for (const grant of kit.items ?? []) checkItem(grant.item, {});
    for (const id of kit.choose?.from ?? []) checkItem(id, {});
    if (kit.choose && kit.choose.count > kit.choose.from.length) {
      problems.push({ level: 'warning', code: 'chooseTooMany' });
    }
  };
  if (story.professions.length === 0) checkKit(story.hero);
  story.professions.forEach(checkKit);

  // An item can be used on any page, so the pages it leads to count as reachable.
  const itemTargets: PageId[] = [];
  for (const item of story.items) {
    const place = { itemId: item.id };
    const effects: Effect[] = [];
    forEachEffect(item.use?.effects, (effect) => {
      effects.push(effect);
      if (effect.type === 'if') checkConditions([effect.when], place);
      if (effect.type === 'goto') {
        itemTargets.push(effect.page);
        checkPage(effect.page, place);
      }
    });
    checkEffects(effects, place);
    checkTexts([], effects, place);
  }

  // Pages: broken links, dead ends, and which pages can be reached from the start.
  const links = new Map<PageId, PageId[]>();
  for (const page of story.pages) {
    const parts = pageParts(page);
    links.set(page.id, parts.targets);
    checkEffects(parts.effects, { pageId: page.id });
    checkConditions(parts.conditions, { pageId: page.id });
    if (page.shop) {
      checkCounter(page.shop.counter, { pageId: page.id });
      for (const offer of [...page.shop.goods, ...(page.shop.wants ?? [])]) checkItem(offer.item, { pageId: page.id });
    }
    checkTexts(
      [page.text, ...(page.extraTexts ?? []).map((extra) => extra.text), ...page.actions.flatMap((action) => [action.label, action.lockedHint])],
      parts.effects,
      { pageId: page.id },
    );
    if (page.actions.some((action) => action.label.trim() === '')) {
      problems.push({ level: 'warning', code: 'emptyLabel', pageId: page.id });
    }
    for (const target of parts.targets) checkPage(target, { pageId: page.id });
    if (!page.ending && parts.waysOn === 0) {
      problems.push({ level: 'warning', code: 'deadEnd', pageId: page.id });
    }
  }
  const reached = new Set<PageId>();
  const queue: PageId[] = pageIds.has(story.startPage) ? [story.startPage, ...itemTargets] : [];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    queue.push(...(links.get(id) ?? []));
  }
  for (const page of story.pages) {
    if (!reached.has(page.id)) problems.push({ level: 'warning', code: 'unreachablePage', pageId: page.id });
  }

  return problems;
}
