import type { StatName, Story, Value } from './types.ts';

/**
 * Numbers inside story texts: "You have {Gold} coins". Between the braces is a name as the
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
