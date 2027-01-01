import type { ActionId, CounterId, ItemId, NamedValue, PageId, ProfessionId, StatName } from '../format/types.ts';

export const STATE_VERSION = 1;

/**
 * Everything that changes while playing. Plain JSON on purpose: saving a game is
 * `JSON.stringify(state)` and continuing later is `JSON.parse`.
 */
export interface GameState {
  version: number;
  storyId: string;
  profession?: ProfessionId;
  /** Only in stories that ask for it. */
  heroName?: string;
  /** Base values, without item bonuses. */
  stats: Record<StatName, number>;
  /** How many pieces of each item the hero carries. */
  items: Record<ItemId, number>;
  counters: Record<CounterId, number>;
  /** How many times each page was entered. */
  visits: Record<PageId, number>;
  /** How many times each action was used. */
  done: Record<ActionId, number>;
  /** Pages whose fight was won. */
  won: Record<PageId, boolean>;
  /** How many pieces of each item were bought in the shop of each page. Missing before the first purchase. */
  bought?: Record<PageId, Record<ItemId, number>>;
  pageId: PageId;
  /**
   * Where the hero goes next, once the player has read what just happened ("continue").
   * Set when a choice told the player something and then leads to another page, so
   * the result shows on the page where it happened, not on the next one.
   */
  moveTo?: PageId;
  /** Present while a fight is going on. */
  combat?: CombatState;
  over?: 'dead';
  /** State of the random number generator, so dice rolls survive a reload. */
  rng: number;
  /** What happened during the last command, for the player to show ("You got: Key"). */
  notices: Notice[];
  /**
   * Everything that happened on the current page, oldest first, so a conversation stays
   * readable. Starts empty on every page. Missing in saves from older versions.
   */
  log?: LogEntry[];
  /**
   * The game as it was before the hero's last choice outside a fight, so that death does
   * not have to mean starting over. Missing before the first choice.
   */
  checkpoint?: Checkpoint;
  /**
   * The pages the hero went through, oldest first, for reading again. The last one is the
   * page where the hero is now. Missing in saves from older versions.
   */
  journey?: JourneyEntry[];
}

/** The journey only ever grows after a checkpoint, so its length is enough to return to it. */
export type Checkpoint = Omit<GameState, 'checkpoint' | 'journey'> & { journeyLength?: number };

/** One stop on the journey: a page as the player saw it, and what happened there. */
export interface JourneyEntry {
  page: PageId;
  /**
   * The texts with their numbers as they were then. The key is the place on the page
   * (0 is the page text, then the extra texts), so a text whose number changes is kept once.
   */
  texts: Record<number, string>;
  /** What happened there; filled in when the hero leaves. */
  log?: LogEntry[];
  fight?: 'win' | 'lose' | 'fled';
  /** The choice that led away. */
  choice?: string;
}

/** Only the last pages are kept, so that a very long game still fits in a save. */
export const JOURNEY_LIMIT = 200;

/** One command on the current page: the choice the player picked (if any) and what it caused. */
export interface LogEntry {
  /** The text of the picked choice, shown as the hero's line. Only when the hero stayed. */
  choice?: string;
  notices: Notice[];
}

/** A page's log keeps this many entries, so a choice repeated forever cannot grow a save. */
export const LOG_LIMIT = 30;

export interface CombatState {
  enemyHp: number;
  round: number;
  last?: RoundLog;
  /** Set when the fight is decided; the player then confirms with "continue". */
  outcome?: 'win' | 'lose';
}

/** One blow: `roll + attack - defense = damage`. */
export interface StrikeLog {
  roll: number;
  attack: number;
  defense: number;
  damage: number;
}

export interface RoundLog {
  hero: StrikeLog;
  /** Missing when the enemy fell before it could strike back. */
  enemy?: StrikeLog;
}

/** Things worth telling the player about. */
export type Notice =
  | { kind: 'itemGained'; item: ItemId; count: number }
  | { kind: 'itemLost'; item: ItemId; count: number }
  | { kind: 'itemUsed'; item: ItemId }
  /** One piece bought or sold in a shop. The counter is the money. */
  | { kind: 'bought' | 'sold'; item: ItemId; counter: CounterId; price: number }
  | { kind: 'statChanged'; stat: StatName; by: number }
  | { kind: 'counterChanged'; counter: CounterId; by: number }
  | { kind: 'message'; text: string }
  /** `roll + bonus` against `need`. The bonus is kept as it was then, for the page's log. */
  | { kind: 'diceCheck'; roll: number; add?: NamedValue; bonus: number; need: number; success: boolean }
  /** An action pointed to a page that does not exist (unfinished story). */
  | { kind: 'brokenLink'; target: PageId };

/**
 * Everything that happens in the game, in order. The player shows the notices; other
 * listeners can react to the rest (later: sound effects, switching to combat music).
 */
export type GameEvent =
  | Notice
  | { kind: 'pageEnter'; page: PageId }
  | { kind: 'action'; action: ActionId }
  | { kind: 'combatStart'; page: PageId }
  | { kind: 'combatRound'; round: RoundLog }
  | { kind: 'combatEnd'; page: PageId; outcome: 'win' | 'lose' | 'fled' }
  | { kind: 'ending'; page: PageId; ending: 'victory' | 'defeat' | 'neutral' }
  | { kind: 'gameOver' };

const NOTICE_KINDS = new Set<GameEvent['kind']>([
  'itemGained',
  'itemLost',
  'itemUsed',
  'bought',
  'sold',
  'statChanged',
  'counterChanged',
  'message',
  'diceCheck',
  'brokenLink',
]);

export function isNotice(event: GameEvent): event is Notice {
  return NOTICE_KINDS.has(event.kind);
}
