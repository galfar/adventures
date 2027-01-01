import type {
  Action,
  ActionId,
  CounterDef,
  CounterId,
  Effect,
  Enemy,
  ItemDef,
  ItemId,
  Page,
  PageId,
  Profession,
  ProfessionId,
  ShopOffer,
  StartingKit,
  StatName,
  Story,
} from '../format/types.ts';
import { buildIndex, effectiveStat, fillValues, heroName, test, valueOf, type StoryIndex } from './conditions.ts';
import { cleanName } from '../format/placeholders.ts';
import type { TestKit } from './needs.ts';
import { DIE_SIDES, nextRandom, strike } from './rules.ts';
import {
  isNotice,
  JOURNEY_LIMIT,
  LOG_LIMIT,
  STATE_VERSION,
  type GameEvent,
  type GameState,
  type JourneyEntry,
  type LogEntry,
  type Notice,
  type RoundLog,
} from './state.ts';

/** What the player chose on the "create your hero" screen. */
export interface SetupChoice {
  profession?: ProfessionId;
  /** Items picked from the kit's "choose X of these" list. */
  items?: ItemId[];
  /** Used only when the story asks for the hero's name. */
  name?: string;
}

/** Everything the player needs to draw the current moment of the game. */
export interface GameView {
  page: Page;
  /**
   * `deadEnd`: a page with nothing to do that the author did not mark as an ending.
   * `moving`: the result of a choice is shown; `moveOn()` goes to the next page.
   */
  status: 'playing' | 'combat' | 'moving' | 'ending' | 'deadEnd' | 'dead';
  /** The page text followed by the extra texts whose condition holds. */
  texts: string[];
  actions: ActionView[];
  combat?: CombatView;
  /** Only while the hero is free to trade: not during a fight or while `moving`. */
  shop?: ShopView;
  hero: HeroView;
  items: ItemView[];
  counters: { def: CounterDef; value: number }[];
  /** What the last command caused. */
  notices: Notice[];
  /** Everything that happened on this page so far, oldest first (includes `notices`). */
  log: LogEntry[];
  /** The hero is dead, but `goBack()` can return to the last choice. */
  canGoBack: boolean;
}

export interface ActionView {
  id: ActionId;
  label: string;
  enabled: boolean;
  /** Why a disabled action cannot be used. */
  hint?: string;
}

export interface CombatView {
  enemy: Enemy;
  enemyHp: number;
  round: number;
  last?: RoundLog;
  outcome?: 'win' | 'lose';
  canFlee: boolean;
}

export interface ShopView {
  /** The counter used as money, and how much of it the hero has. */
  counter: CounterDef;
  money: number;
  goods: OfferView[];
  /** Only what the hero carries right now. */
  wants: OfferView[];
}

export interface OfferView {
  def: ItemDef;
  price: number;
  /** How many the hero carries. */
  owned: number;
  enabled: boolean;
  /** Pieces left to buy; missing when the shop never runs out. */
  left?: number;
  /** How much money the hero lacks for it. */
  missing?: number;
}

export interface HeroView {
  /** Only in stories that ask for it. */
  name?: string;
  profession?: Profession;
  hp: number;
  maxHp: number;
  /** Including item bonuses. */
  attack: number;
  defense: number;
}

export interface ItemView {
  def: ItemDef;
  count: number;
  usable: boolean;
}

/** Protects against stories where pages send the hero around in a circle forever. */
const MAX_JUMPS = 50;

/**
 * The game rules. Knows nothing about the screen: the player calls the commands
 * (`act`, `fightRound`, ...) and then draws what `view()` returns.
 */
export class Game {
  readonly story: Story;
  readonly index: StoryIndex;
  state!: GameState;
  /** Called for everything that happens; meant for things like sound effects. */
  onEvent: ((event: GameEvent) => void) | undefined;
  /** Whether the current command entered a page (so its choice is not the hero's line there). */
  private entered = false;

  constructor(story: Story) {
    this.story = story;
    this.index = buildIndex(story);
  }

  /**
   * Starts a new game. The seed makes the dice repeatable (used by tests). A test kit
   * (play-testing from a page) changes the hero's start before the first page is entered.
   */
  start(choice: SetupChoice = {}, seed: number = (Math.random() * 2 ** 32) | 0, testKit?: TestKit): void {
    const story = this.story;
    const profession = story.professions.find((p) => p.id === choice.profession) ?? story.professions[0];
    const kit: StartingKit = profession ?? story.hero;
    this.state = {
      version: STATE_VERSION,
      storyId: story.id,
      profession: profession?.id,
      stats: { hp: kit.stats.hp, maxHp: kit.stats.hp, attack: kit.stats.attack, defense: kit.stats.defense },
      items: {},
      counters: Object.fromEntries(story.counters.map((c) => [c.id, c.start])),
      visits: {},
      done: {},
      won: {},
      pageId: story.startPage,
      rng: seed,
      notices: [],
      log: [],
    };
    if (story.heroName) this.state.heroName = cleanName(choice.name ?? '') || cleanName(story.heroName.default);
    for (const grant of kit.items ?? []) this.changeItem(grant.item, grant.count ?? 1, true);
    if (kit.choose) {
      const picked = (choice.items ?? []).filter((id) => kit.choose!.from.includes(id));
      for (const id of new Set(picked.slice(0, kit.choose.count))) this.changeItem(id, 1, true);
    }
    if (testKit) this.applyTestKit(testKit);
    this.enterPage(story.startPage);
    this.record();
  }

  /** Continues a saved game. Returns false when the save does not fit this story. */
  restore(saved: GameState): boolean {
    if (!this.fitStory(saved)) return false;
    // The story may have changed so that only the checkpoint no longer fits.
    if (saved.checkpoint && !this.fitStory(saved.checkpoint)) delete saved.checkpoint;
    this.state = saved;
    this.startJourneyHere();
    return true;
  }

  /** Whether a saved state can be played in this story; small differences are repaired. */
  private fitStory(saved: GameState): boolean {
    if (
      saved?.version !== STATE_VERSION ||
      saved.storyId !== this.story.id ||
      !this.index.pages.has(saved.pageId) ||
      (saved.combat !== undefined && !this.index.pages.get(saved.pageId)!.combat)
    ) {
      return false;
    }
    // A page that was deleted from the story since the save: stay where the hero is.
    if (saved.moveTo !== undefined && !this.index.pages.has(saved.moveTo)) delete saved.moveTo;
    // Counters added to the story since the save begin at their start value.
    for (const def of this.story.counters) saved.counters[def.id] ??= def.start;
    return true;
  }

  // ---- Commands -------------------------------------------------------------------

  /** The player picked an action on the current page. */
  act(actionId: ActionId): boolean {
    const action = this.page().actions.find((a) => a.id === actionId);
    if (!action || this.state.combat || this.state.moveTo !== undefined || !this.isAvailable(action) || !this.begin()) return false;
    this.remember();
    // The hero's line keeps the numbers the player saw when picking the choice.
    const label = this.fill(action.label);
    const here = this.state.journey?.at(-1);
    this.state.done[action.id] = (this.state.done[action.id] ?? 0) + 1;
    this.emit({ kind: 'action', action: action.id });
    this.leaveTo(this.runEffects(action.effects) ?? action.target);
    if (here && this.entered) here.choice = label;
    this.record(label);
    return true;
  }

  /** After the result of a choice was shown on its page: goes on to the next page. */
  moveOn(): boolean {
    const target = this.state.moveTo;
    if (target === undefined || !this.begin()) return false;
    this.state.moveTo = undefined;
    this.enterPage(target);
    this.record();
    return true;
  }

  /** Plays one round of the current fight: the hero strikes, then the enemy. */
  fightRound(): boolean {
    const combat = this.state.combat;
    const def = this.page().combat;
    if (!combat || !def || combat.outcome || !this.begin()) return false;
    const { state, index } = this;
    combat.round++;
    const round: RoundLog = {
      hero: strike(this.rollDie(), effectiveStat(state, index, 'attack'), def.enemy.defense),
    };
    combat.enemyHp = Math.max(0, combat.enemyHp - round.hero.damage);
    if (combat.enemyHp === 0) {
      combat.outcome = 'win';
    } else {
      round.enemy = strike(this.rollDie(), def.enemy.attack, effectiveStat(state, index, 'defense'));
      state.stats.hp = Math.max(0, state.stats.hp - round.enemy.damage);
      if (state.stats.hp === 0) combat.outcome = 'lose';
    }
    combat.last = round;
    this.emit({ kind: 'combatRound', round });
    return true;
  }

  /** After the fight is decided: applies the win/lose outcome defined by the author. */
  finishCombat(): boolean {
    const page = this.page();
    const combat = this.state.combat;
    const def = page.combat;
    if (!combat?.outcome || !def || !this.begin()) return false;
    const outcome = combat.outcome;
    this.state.combat = undefined;
    this.emit({ kind: 'combatEnd', page: page.id, outcome });
    this.noteFight(outcome);
    if (outcome === 'win') {
      this.state.won[page.id] = true;
      this.leaveTo(this.runEffects(def.onWin?.effects) ?? def.onWin?.target);
    } else {
      // A lost fight that leads somewhere is survived with the last hit point.
      if (def.onLose?.target !== undefined) this.state.stats.hp = 1;
      const target = this.runEffects(def.onLose?.effects) ?? def.onLose?.target;
      // The same when only a "go to page" among the effects leads on.
      if (def.onLose?.target === undefined && target !== undefined) this.state.stats.hp = Math.max(1, this.state.stats.hp);
      this.leaveTo(target);
    }
    this.record();
    return true;
  }

  /** Runs away from the current fight, if the author allowed it. */
  flee(): boolean {
    const page = this.page();
    const combat = this.state.combat;
    const flee = page.combat?.flee;
    if (!combat || combat.outcome || !flee || !this.begin()) return false;
    const target = this.runEffects(flee.effects) ?? flee.target;
    if (this.index.pages.has(target)) {
      this.state.combat = undefined;
      this.emit({ kind: 'combatEnd', page: page.id, outcome: 'fled' });
      this.noteFight('fled');
      this.leaveTo(target);
    } else if (!this.checkDeath()) {
      // Unfinished story: with nowhere to run the fight goes on, or the hero could just walk past.
      this.emit({ kind: 'brokenLink', target });
    }
    this.record();
    return true;
  }

  /** Uses an item from the bag (e.g. drinks a potion). Also possible between fight rounds. */
  useItem(itemId: ItemId): boolean {
    const def = this.index.items.get(itemId);
    if (!def || !this.isUsable(def) || !this.begin()) return false;
    this.remember();
    this.emit({ kind: 'itemUsed', item: def.id });
    if (def.use!.consumed !== false) this.changeItem(def.id, -1, true);
    const jump = this.runEffects(def.use!.effects);
    // A fight cannot be escaped by an item that jumps to another page.
    this.leaveTo(this.state.combat ? undefined : jump);
    this.record();
    return true;
  }

  /** Buys one piece of an item in the shop on the current page. */
  buy(itemId: ItemId): boolean {
    const shop = this.shop();
    const offer = shop?.goods.find((o) => o.def.id === itemId);
    if (!shop || !offer?.enabled || !this.begin()) return false;
    const bought = ((this.state.bought ??= {})[this.state.pageId] ??= {});
    bought[itemId] = (bought[itemId] ?? 0) + 1;
    this.changeItem(itemId, 1, true);
    this.setCounter(shop.counter.id, shop.money - offer.price, true);
    this.emit({ kind: 'bought', item: itemId, counter: shop.counter.id, price: offer.price });
    this.record();
    return true;
  }

  /** Sells one piece of an item to the shop on the current page. */
  sell(itemId: ItemId): boolean {
    const shop = this.shop();
    const offer = shop?.wants.find((o) => o.def.id === itemId);
    if (!shop || !offer?.enabled || !this.begin()) return false;
    this.changeItem(itemId, -1, true);
    this.setCounter(shop.counter.id, shop.money + offer.price, true);
    this.emit({ kind: 'sold', item: itemId, counter: shop.counter.id, price: offer.price });
    this.record();
    return true;
  }

  /** After death: returns to the moment before the last choice, with everything as it was then. */
  goBack(): boolean {
    const { checkpoint, rng } = this.state;
    if (!checkpoint || !this.canGoBack()) return false;
    // The dice go on from where they are; otherwise the same fight would end the same way again.
    const { journeyLength = 0, ...before } = checkpoint;
    this.state = { ...before, rng, journey: this.state.journey?.slice(0, journeyLength) };
    this.startJourneyHere();
    // The hero is choosing again.
    delete this.state.journey!.at(-1)!.choice;
    return true;
  }

  // ---- Play-testing ---------------------------------------------------------------
  // Only the editor's play-test uses these. They bend the rules on purpose.

  /**
   * Applies one effect right now, for example "give a key" or "set gold to 20". A `goto`
   * moves straight there. Also works after death, so testing can go on.
   */
  testEffect(effect: Effect): boolean {
    const state = this.state;
    this.remember();
    state.over = undefined;
    if (!this.begin()) return false;
    const jump = this.runEffect(effect);
    if (jump !== undefined) {
      state.moveTo = undefined;
      this.enterPage(jump);
    }
    this.checkDeath();
    this.record();
    return true;
  }

  /** Ends the current fight as won; the player then confirms as usual. */
  testWinFight(): boolean {
    const combat = this.state.combat;
    if (!combat || combat.outcome) return false;
    combat.enemyHp = 0;
    combat.outcome = 'win';
    return true;
  }

  private applyTestKit(kit: TestKit): void {
    const state = this.state;
    for (const [id, count] of Object.entries(kit.items ?? {})) {
      if (!this.index.items.has(id)) continue;
      if (count > 0) state.items[id] = count;
      else delete state.items[id];
    }
    for (const [id, value] of Object.entries(kit.counters ?? {})) if (this.index.counters.has(id)) state.counters[id] = value;
    for (const [stat, value] of Object.entries(kit.stats ?? {}) as [StatName, number][]) {
      state.stats[stat] = value;
      // Hit points above the maximum would be cut back; raise the maximum instead.
      if (stat === 'hp') state.stats.maxHp = Math.max(state.stats.maxHp, value);
    }
    for (const id of kit.did ?? []) state.done[id] = Math.max(1, state.done[id] ?? 0);
    for (const id of kit.visited ?? []) state.visits[id] = Math.max(1, state.visits[id] ?? 0);
    for (const id of kit.won ?? []) state.won[id] = true;
  }

  // ---- View -----------------------------------------------------------------------

  view(): GameView {
    const { state, index } = this;
    const page = this.page();
    const texts = Object.values(this.texts());

    const actions: ActionView[] = [];
    if (!state.combat && !state.over && state.moveTo === undefined) {
      for (const action of page.actions) {
        if (action.once && state.done[action.id]) continue;
        if (test(action.when, state, index)) actions.push({ id: action.id, label: this.fill(action.label), enabled: true });
        else if (action.lockedHint) {
          actions.push({ id: action.id, label: this.fill(action.label), enabled: false, hint: this.fill(action.lockedHint) });
        }
      }
    }

    const shop = this.shop();
    // A choice may open up after buying a key. Without any choices, shopping leads nowhere.
    const canTrade = page.actions.length > 0 && !!shop && [...shop.goods, ...shop.wants].some((offer) => offer.enabled);

    let status: GameView['status'];
    if (state.over) status = 'dead';
    else if (state.combat) status = 'combat';
    else if (state.moveTo !== undefined) status = 'moving';
    else if (page.ending) status = 'ending';
    else status = canTrade || actions.some((a) => a.enabled) ? 'playing' : 'deadEnd';

    const items: ItemView[] = [];
    for (const def of this.story.items) {
      const count = state.items[def.id] ?? 0;
      if (count > 0) items.push({ def, count, usable: this.isUsable(def) });
    }

    return {
      page,
      status,
      texts,
      actions,
      combat:
        state.combat && page.combat && !state.over
          ? {
              enemy: page.combat.enemy,
              enemyHp: state.combat.enemyHp,
              round: state.combat.round,
              last: state.combat.last,
              outcome: state.combat.outcome,
              canFlee: !!page.combat.flee && !state.combat.outcome,
            }
          : undefined,
      shop,
      hero: {
        name: heroName(this.story, state),
        profession: state.profession ? index.professions.get(state.profession) : undefined,
        hp: state.stats.hp,
        maxHp: state.stats.maxHp,
        attack: effectiveStat(state, index, 'attack'),
        defense: effectiveStat(state, index, 'defense'),
      },
      items,
      counters: this.story.counters.map((def) => ({ def, value: state.counters[def.id] ?? def.start })),
      notices: state.notices,
      // Saves from before the log existed still show what the last command did.
      log: state.log ?? (state.notices.length > 0 ? [{ notices: state.notices }] : []),
      canGoBack: this.canGoBack(),
    };
  }

  /** The pages so far with what happened on them, oldest first; the last one is the current page. */
  journey(): JourneyEntry[] {
    const entries = this.state.journey ?? [];
    return entries.map((entry, i) => (i === entries.length - 1 ? { ...entry, log: this.state.log } : entry));
  }

  // ---- Internals ------------------------------------------------------------------

  private fill(text: string): string {
    return fillValues(text, this.story, this.state, this.index);
  }

  /** The texts to show now, by their place on the page: 0 is the page text, then the extra texts. */
  private texts(): Record<number, string> {
    const page = this.page();
    const texts: Record<number, string> = { 0: this.fill(page.text) };
    page.extraTexts?.forEach((extra, i) => {
      if (test(extra.when, this.state, this.index)) texts[i + 1] = this.fill(extra.text);
    });
    return texts;
  }

  private page(): Page {
    return this.index.pages.get(this.state.pageId)!;
  }

  /** The shop of the current page, as long as the hero is free to trade in it. */
  private shop(): ShopView | undefined {
    const { state, index } = this;
    const { shop, ending } = this.page();
    const counter = shop && index.counters.get(shop.counter);
    if (!counter || ending || state.combat || state.over || state.moveTo !== undefined) return undefined;
    const money = state.counters[counter.id] ?? counter.start;
    const bought = state.bought?.[state.pageId];
    /** Without items that were deleted from the story, and each item only once. */
    const known = (offers: ShopOffer[] | undefined) =>
      (offers ?? []).flatMap((offer, i) => {
        const def = index.items.get(offer.item);
        if (!def || offers!.findIndex((other) => other.item === offer.item) < i) return [];
        return [{ def, price: offer.price, stock: offer.stock, owned: state.items[def.id] ?? 0 }];
      });
    return {
      counter,
      money,
      goods: known(shop.goods).map(({ stock, ...offer }) => {
        const left = stock === undefined ? undefined : Math.max(0, stock - (bought?.[offer.def.id] ?? 0));
        // Paying must not go below the counter's own minimum, or the item would be cheaper than it says.
        const missing = Math.max(0, offer.price + Math.max(0, counter.min ?? 0) - money);
        return { ...offer, left, missing: missing || undefined, enabled: left !== 0 && missing === 0 };
      }),
      wants: known(shop.wants)
        .filter((offer) => offer.owned > 0)
        .map(({ def, price, owned }) => ({ def, price, owned, enabled: true })),
    };
  }

  /** Every command starts here: nothing works after the game is over, old notices go away. */
  private begin(): boolean {
    if (this.state.over) return false;
    this.state.notices = [];
    this.entered = false;
    return true;
  }

  /**
   * Keeps the game as it is now for `goBack()`. Called before every choice, but not in a
   * fight: going back leads to before the fight, where the hero can prepare or go elsewhere.
   */
  private remember(): void {
    const { checkpoint: _, journey, ...now } = this.state;
    if (now.combat || now.over || now.moveTo !== undefined) return;
    // Shortened only here: after a checkpoint its length must stay true.
    if (journey && journey.length > JOURNEY_LIMIT) journey.splice(0, journey.length - JOURNEY_LIMIT);
    this.state.checkpoint = { ...structuredClone(now), journeyLength: journey?.length };
  }

  private canGoBack(): boolean {
    return !!this.state.over && !!this.state.checkpoint && this.story.checkpoints !== false;
  }

  /**
   * Adds what the command caused to the page's log. The picked choice is the hero's
   * line, but only when the hero is still on the page where it was picked.
   */
  private record(choice?: string): void {
    const state = this.state;
    // Texts that appeared just now join the journey; what was read before stays as it was.
    const here = state.journey?.at(-1);
    if (here) here.texts = { ...this.texts(), ...here.texts };
    if (state.notices.length === 0) return;
    const log = (state.log ??= []);
    log.push({ choice: this.entered ? undefined : choice, notices: [...state.notices] });
    if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT);
  }

  private noteFight(result: JourneyEntry['fight']): void {
    const here = this.state.journey?.at(-1);
    if (here) here.fight = result;
  }

  /** Makes sure the journey ends on the current page (saves from older versions have none). */
  private startJourneyHere(): void {
    const journey = (this.state.journey ??= []);
    if (journey.at(-1)?.page !== this.state.pageId) journey.push({ page: this.state.pageId, texts: this.texts() });
  }

  private emit(event: GameEvent): void {
    if (isNotice(event)) this.state.notices.push(event);
    this.onEvent?.(event);
  }

  private isAvailable(action: Action): boolean {
    return !(action.once && this.state.done[action.id]) && test(action.when, this.state, this.index);
  }

  private isUsable(def: ItemDef): boolean {
    const { state } = this;
    return !!def.use && (state.items[def.id] ?? 0) > 0 && !state.over && !state.combat?.outcome && state.moveTo === undefined;
  }

  private rollDie(): number {
    const { value, seed } = nextRandom(this.state.rng);
    this.state.rng = seed;
    return 1 + Math.floor(value * DIE_SIDES);
  }

  /**
   * After a command's effects: the hero may have died, or moves on to another page.
   * When the effects told the player something ("You hold your breath... and it
   * works!") or rolled a die, the move waits for `moveOn()`, so that text is read on this page.
   */
  private leaveTo(target: PageId | undefined): void {
    if (this.checkDeath()) return;
    if (target === undefined) return;
    if (this.state.notices.some((n) => n.kind === 'message' || n.kind === 'diceCheck')) this.state.moveTo = target;
    else this.enterPage(target);
  }

  private checkDeath(): boolean {
    if (this.state.over) return true;
    if (this.state.stats.hp > 0) return false;
    this.state.over = 'dead';
    this.emit({ kind: 'gameOver' });
    return true;
  }

  /** Goes to a page and adds it to the journey. Pages that only send the hero on are not in it. */
  private enterPage(target: PageId): void {
    const { log } = this.state;
    this.entered = false;
    this.walkTo(target);
    if (!this.entered) return;
    const journey = (this.state.journey ??= []);
    const left = journey.at(-1);
    if (left) left.log = log?.length ? log : undefined;
    journey.push({ page: this.state.pageId, texts: {} });
  }

  private walkTo(target: PageId): void {
    const state = this.state;
    let next: PageId | undefined = target;
    for (let jumps = 0; next !== undefined && jumps < MAX_JUMPS; jumps++) {
      const page = this.index.pages.get(next);
      if (!page) {
        // Unfinished story: stay where we are and tell the player.
        this.emit({ kind: 'brokenLink', target: next });
        return;
      }
      state.pageId = page.id;
      state.combat = undefined;
      // A new page (or a new visit) starts with an empty log.
      state.log = [];
      this.entered = true;
      const visits = (state.visits[page.id] ?? 0) + 1;
      state.visits[page.id] = visits;
      this.emit({ kind: 'pageEnter', page: page.id });
      next = (visits === 1 ? this.runEffects(page.onFirstVisit) : undefined) ?? this.runEffects(page.onEveryVisit);
      if (this.checkDeath()) return;
      if (next !== undefined) continue;
      if (page.combat && !state.won[page.id]) {
        state.combat = { enemyHp: page.combat.enemy.hp, round: 0 };
        this.emit({ kind: 'combatStart', page: page.id });
      } else if (page.ending) {
        this.emit({ kind: 'ending', page: page.id, ending: page.ending });
      }
    }
  }

  /** Runs effects in order. Returns the page of a `goto`, which also ends the list. */
  private runEffects(effects: Effect[] | undefined): PageId | undefined {
    for (const effect of effects ?? []) {
      const jump = this.runEffect(effect);
      if (jump !== undefined) return jump;
    }
    return undefined;
  }

  private runEffect(effect: Effect): PageId | undefined {
    const state = this.state;
    switch (effect.type) {
      case 'giveItem':
        this.changeItem(effect.item, effect.count ?? 1);
        return undefined;
      case 'takeItem':
        this.changeItem(effect.item, -(effect.count ?? 1));
        return undefined;
      case 'changeStat':
        this.setStat(effect.stat, state.stats[effect.stat] + effect.by);
        return undefined;
      case 'setStat':
        this.setStat(effect.stat, effect.to);
        return undefined;
      case 'changeCounter':
        this.setCounter(effect.counter, (state.counters[effect.counter] ?? 0) + effect.by);
        return undefined;
      case 'setCounter':
        this.setCounter(effect.counter, effect.to);
        return undefined;
      case 'message':
        // Filled in now: the page's log must not change when the number does.
        this.emit({ kind: 'message', text: this.fill(effect.text) });
        return undefined;
      case 'goto':
        return effect.page;
      case 'if':
        return this.runEffects(test(effect.when, state, this.index) ? effect.then : effect.else);
      case 'chance': {
        const { value, seed } = nextRandom(state.rng);
        state.rng = seed;
        return this.runEffects(value * 100 < effect.percent ? effect.then : effect.else);
      }
      case 'diceCheck': {
        const roll = this.rollDie();
        const { add, need } = effect;
        const bonus = add ? valueOf(add, state, this.index) : 0;
        const success = roll + bonus >= need;
        this.emit({ kind: 'diceCheck', roll, add, bonus, need, success });
        return this.runEffects(success ? effect.then : effect.else);
      }
      default:
        // An effect from a newer version of the format (e.g. a sound): skip it.
        return undefined;
    }
  }

  private changeItem(id: ItemId, by: number, silent = false): void {
    if (!this.index.items.has(id)) return;
    const before = this.state.items[id] ?? 0;
    const after = Math.max(0, before + by);
    if (after === before) return;
    if (after === 0) delete this.state.items[id];
    else this.state.items[id] = after;
    if (silent) return;
    if (after > before) this.emit({ kind: 'itemGained', item: id, count: after - before });
    else this.emit({ kind: 'itemLost', item: id, count: before - after });
  }

  private setStat(stat: StatName, value: number): void {
    const stats = this.state.stats;
    const before = stats[stat];
    if (stat === 'hp') value = Math.min(stats.maxHp, Math.max(0, value));
    else if (stat === 'maxHp') value = Math.max(1, value);
    else value = Math.max(0, value);
    if (!Number.isFinite(value) || value === before) return;
    stats[stat] = value;
    if (stat === 'maxHp') stats.hp = Math.min(stats.hp, value);
    this.emit({ kind: 'statChanged', stat, by: value - before });
  }

  private setCounter(id: CounterId, value: number, silent = false): void {
    const def = this.index.counters.get(id);
    if (!def || !Number.isFinite(value)) return;
    const before = this.state.counters[id] ?? def.start;
    if (def.min !== undefined) value = Math.max(def.min, value);
    if (def.max !== undefined) value = Math.min(def.max, value);
    if (value === before) return;
    this.state.counters[id] = value;
    if (!silent) this.emit({ kind: 'counterChanged', counter: id, by: value - before });
  }
}
