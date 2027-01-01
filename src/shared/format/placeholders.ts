import type { StatName, Story, Value } from './types.ts';

/**
 * Numbers and the hero's name inside story texts: "You have {Gold} coins, {Name}". Between the braces is a name as the
 * author sees it, because authors never see ids. Capital letters and spaces around the name
 * do not matter. A name that means nothing stays in the text as it was written.
 */

const PLACEHOLDER = /\{([^{}\n]+)\}/g;

/** The hero's own numbers. Both languages work in every story, whatever the editor was set to. */
const STAT_NAMES: Record<string, StatName> = {
  'hit points': 'hp',
  hp: 'hp',
  životy: 'hp',
  'maximum hit points': 'maxHp',
  'maximum životů': 'maxHp',
  attack: 'attack',
  útok: 'attack',
  defense: 'defense',
  defence: 'defense',
  obrana: 'defense',
};

/** The words for the hero's name, in both languages as well. */
const NAME_WORDS = new Set(['name', "hero's name", 'hero name', 'jméno', 'jméno hrdiny']);

// `normalize`: the same Czech letter can be stored in two ways, depending on the keyboard.
const simplify = (name: string) => name.normalize('NFC').trim().toLowerCase();

/** What a name between braces stands for: a counter, how many of an item, or a hero's number. */
export function findValue(story: Pick<Story, 'counters' | 'items'>, name: string): Value | undefined {
  const wanted = simplify(name);
  if (wanted === '') return undefined;
  const counter = story.counters.find((c) => simplify(c.name) === wanted);
  if (counter) return { counter: counter.id };
  const item = story.items.find((i) => simplify(i.name) === wanted);
  if (item) return { itemCount: item.id };
  return Object.hasOwn(STAT_NAMES, wanted) ? { stat: STAT_NAMES[wanted]! } : undefined;
}

/** Whether these words between braces mean the hero's name. A counter or an item called the same goes first. */
export function isHeroName(story: Pick<Story, 'counters' | 'items'>, name: string): boolean {
  return NAME_WORDS.has(simplify(name)) && findValue(story, name) === undefined;
}

/** The longest name of a hero, so that it fits in the texts and next to the numbers. */
export const NAME_LENGTH = 30;

/** A typed name without what would change the look of a text: line breaks, stars, braces. */
export function cleanName(typed: string): string {
  const plain = typed.replace(/[*{}]/g, '').replace(/\s+/g, ' ').trim();
  return [...plain].slice(0, NAME_LENGTH).join('').trim();
}

/** Replaces every `{name}` for which `replace` returns something; the others stay. */
export function replacePlaceholders(text: string, replace: (name: string) => string | number | undefined): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => String(replace(name) ?? whole));
}

/** The names between braces in a text. */
export function placeholderNames(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((match) => match[1]!);
}

/** Whether two names mean the same between braces. */
export const sameName = (a: string, b: string): boolean => simplify(a) === simplify(b);
