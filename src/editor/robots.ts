import { Game, type ActionView, type GameView } from '../shared/engine/game.ts';
import { nextRandom } from '../shared/engine/rules.ts';
import type { ActionId, ItemId, Page, PageId, ProfessionId, StartingKit, Story } from '../shared/format/types.ts';
import { pageLinks } from './ops.ts';

/**
 * The robot play-test: robots play the story hundreds of times with the real rules, and the
 * report says how it went. It finds what the hints cannot: fights nobody wins, conditions
 * that can never be true, and circles without a way out.
 *
 * Two kinds of robots:
 *  - Players choose at random, a little like a reader on the first try. Only their games
 *    make the numbers.
 *  - Explorers come after them. Each one heads for a place that no robot has got to yet. They
 *    only shorten the lists of such places, so that a rare path is not reported as impossible.
 */

export const PLAYERS = 500;
export const EXPLORERS = 300;
/** A game that takes longer than this many moves is going round in circles. */
const MAX_MOVES = 1000;

export interface Count {
  pageId: PageId;
  count: number;
}

export interface RobotReport {
  /** Games of the players; explorers are not in any number below. */
  games: number;
  /** All endings of the story, the most frequent first. */
  endings: (Count & { ending: NonNullable<Page['ending']> })[];
  deaths: number;
  /** Pages where the hero died, the deadliest first. */
  deathPages: Count[];
  /** Pages with nothing to do that are not marked as an ending. */
  stuck: Count[];
  /** Games that never ended, by the page where the robot gave up: that is somewhere in the circle. */
  lost: Count[];
  professions: { id: ProfessionId; games: number; victories: number }[];
  /** Fights fought to the end (running away does not count), the hardest first. */
  fights: { pageId: PageId; fought: number; won: number }[];
  /** What no robot managed, explorers included. */
  unseenPages: PageId[];
  unpickedChoices: { pageId: PageId; actionId: ActionId }[];
}

const add = <K>(map: Map<K, number>, key: K) => void map.set(key, (map.get(key) ?? 0) + 1);

export class RobotTest {
  private readonly story: Story;
  private seed: number;
  private players = 0;
  private explorers = 0;

  private readonly endings = new Map<PageId, number>();
  private readonly deaths = new Map<PageId, number>();
  private readonly stuck = new Map<PageId, number>();
  private readonly lost = new Map<PageId, number>();
  private readonly byProfession = new Map<ProfessionId, number>();
  private readonly victories = new Map<ProfessionId, number>();
  private readonly fightsWon = new Map<PageId, number>();
  private readonly fightsLost = new Map<PageId, number>();
  private readonly seen = new Set<PageId>();
  /** Choices that any robot picked. */
  private readonly picked = new Set<ActionId>();
  /** The pages from which each page can be reached in one step. */
  private readonly waysTo = new Map<PageId, PageId[]>();

  constructor(story: Story, seed: number = (Math.random() * 2 ** 32) | 0) {
    this.story = story;
    this.seed = seed;
    for (const page of story.pages) {
      for (const { target } of pageLinks(page)) this.waysTo.set(target, [...(this.waysTo.get(target) ?? []), page.id]);
    }
  }

  /** From 0 to 1. Explorers may finish early, so it can jump at the end. */
  get progress(): number {
    return (this.players + this.explorers) / (PLAYERS + EXPLORERS);
  }

  /** Plays one game. Returns false when the test is complete. */
  playNext(): boolean {
    if (this.players < PLAYERS) {
      this.players++;
      this.play(false);
      return true;
    }
    if (this.explorers < EXPLORERS && (this.unseenPages().length > 0 || this.unpickedChoices().length > 0)) {
      this.explorers++;
      this.play(true);
      return true;
    }
    return false;
  }

  report(): RobotReport {
    const sorted = (map: Map<PageId, number>): Count[] => [...map].map(([pageId, count]) => ({ pageId, count })).sort((a, b) => b.count - a.count);
    const fights = [...new Set([...this.fightsWon.keys(), ...this.fightsLost.keys()])].map((pageId) => {
      const won = this.fightsWon.get(pageId) ?? 0;
      return { pageId, won, fought: won + (this.fightsLost.get(pageId) ?? 0) };
    });
    return {
      games: this.players,
      endings: this.story.pages
        .flatMap((page) => (page.ending ? [{ pageId: page.id, ending: page.ending, count: this.endings.get(page.id) ?? 0 }] : []))
        .sort((a, b) => b.count - a.count),
      deaths: [...this.deaths.values()].reduce((sum, count) => sum + count, 0),
      deathPages: sorted(this.deaths),
      stuck: sorted(this.stuck),
      lost: sorted(this.lost),
      professions: this.story.professions.map(({ id }) => ({ id, games: this.byProfession.get(id) ?? 0, victories: this.victories.get(id) ?? 0 })),
      fights: fights.sort((a, b) => a.won / a.fought - b.won / b.fought),
      unseenPages: this.unseenPages(),
      unpickedChoices: this.unpickedChoices(),
    };
  }

  private unseenPages(): PageId[] {
    return this.story.pages.filter((page) => !this.seen.has(page.id)).map((page) => page.id);
  }

  /** Only on pages somebody saw: on the others it is no surprise. */
  private unpickedChoices(): RobotReport['unpickedChoices'] {
    return this.story.pages
      .filter((page) => this.seen.has(page.id))
      .flatMap((page) => page.actions.filter((action) => !this.picked.has(action.id)).map((action) => ({ pageId: page.id, actionId: action.id })));
  }

  // ---- One game -------------------------------------------------------------------

  private random(): number {
    const { value, seed } = nextRandom(this.seed);
    this.seed = seed;
    return value;
  }

  private chance(probability: number): boolean {
    return this.random() < probability;
  }

  private play(explorer: boolean): void {
    const { story } = this;
    const profession = story.professions[Math.floor(this.random() * story.professions.length)];
    const game = new Game(story);
    /** Choices that led nowhere in this game, because their page does not exist yet. */
    const broken = new Set<ActionId>();
    let lastPick: ActionId | undefined;
    const route = explorer ? this.routeToMissed() : undefined;
    game.onEvent = (event) => {
      if (event.kind === 'pageEnter') this.seen.add(event.page);
      else if (event.kind === 'action') this.picked.add(event.action);
      else if (event.kind === 'brokenLink' && lastPick !== undefined) broken.add(lastPick);
      else if (event.kind === 'combatEnd' && !explorer) {
        if (event.outcome === 'win') add(this.fightsWon, event.page);
        else if (event.outcome === 'lose') add(this.fightsLost, event.page);
      }
    };
    game.start({ profession: profession?.id, items: this.pickItems(profession ?? story.hero) }, (this.random() * 2 ** 32) | 0);

    let result: 'dead' | 'ending' | 'stuck' | 'lost' = 'lost';
    for (let moves = 0; moves < MAX_MOVES; moves++) {
      const view = game.view();
      if (view.status === 'dead' || view.status === 'ending') {
        result = view.status;
        break;
      }
      if (view.status === 'moving') {
        game.moveOn();
        continue;
      }
      if (this.maybeUseItem(game, view, explorer)) continue;
      if (view.combat) {
        if (view.combat.outcome) game.finishCombat();
        else if (view.combat.canFlee && this.chance(view.hero.hp < view.hero.maxHp * 0.35 ? 0.6 : 0.03)) game.flee();
        else game.fightRound();
        continue;
      }
      const choices = view.actions.filter((action) => action.enabled && !broken.has(action.id));
      // With no other way on, the shop may sell what opens one.
      if (this.maybeTrade(game, view, choices.length === 0 && view.status !== 'deadEnd')) continue;
      if (choices.length === 0) {
        result = 'stuck';
        break;
      }
      // Not always straight to the goal: a key for its door may be somewhere else.
      lastPick = route && this.chance(0.7) ? this.towards(route, view.page, choices) : this.leastUsedHere(choices, game);
      game.act(lastPick);
    }

    if (explorer) return;
    const pageId = game.state.pageId;
    const victory = result === 'ending' && game.view().page.ending === 'victory';
    if (profession) {
      add(this.byProfession, profession.id);
      if (victory) add(this.victories, profession.id);
    }
    add({ dead: this.deaths, ending: this.endings, stuck: this.stuck, lost: this.lost }[result], pageId);
  }

  /** "Choose X of these" at the start: any of them. */
  private pickItems(kit: StartingKit): ItemId[] {
    const offered = [...(kit.choose?.from ?? [])];
    const picked: ItemId[] = [];
    while (offered.length > 0 && picked.length < (kit.choose?.count ?? 0)) picked.push(...offered.splice(Math.floor(this.random() * offered.length), 1));
    return picked;
  }

  /** Mostly when hurt, because most usable items heal; sometimes just to see what happens. */
  private maybeUseItem(game: Game, view: GameView, explorer: boolean): boolean {
    const usable = view.items.filter((item) => item.usable);
    if (usable.length === 0) return false;
    const hurt = view.hero.hp < view.hero.maxHp * 0.4;
    if (!this.chance(hurt ? 0.7 : explorer ? 0.1 : 0.03)) return false;
    return game.useItem(usable[Math.floor(this.random() * usable.length)]!.def.id);
  }

  /** Buys something new rather than more of the same; sells now and then. */
  private maybeTrade(game: Game, { shop }: GameView, must: boolean): boolean {
    const offers = [
      ...(shop?.goods ?? []).filter((offer) => offer.enabled).map((offer) => ({ weight: 1 / (1 + offer.owned) ** 2, run: () => game.buy(offer.def.id) })),
      ...(shop?.wants ?? []).map((offer) => ({ weight: 0.3, run: () => game.sell(offer.def.id) })),
    ];
    if (offers.length === 0 || !(must || this.chance(0.35))) return false;
    return offers[this.weighted(offers.map((offer) => offer.weight))]!.run();
  }

  /** At random, but what was already picked in this game is less tempting, as it is for people. */
  private leastUsedHere(choices: ActionView[], game: Game): ActionId {
    const weights = choices.map((choice) => 1 / (1 + (game.state.done[choice.id] ?? 0)) ** 2);
    return choices[this.weighted(weights)]!.id;
  }

  /** A random position in the list; twice the weight means twice as often. */
  private weighted(weights: number[]): number {
    let rest = this.random() * weights.reduce((sum, weight) => sum + weight, 0);
    const index = weights.findIndex((weight) => (rest -= weight) < 0);
    return index < 0 ? weights.length - 1 : index;
  }

  /** How many steps each page is from one missed page or choice, along the links of the map. */
  private routeToMissed(): Map<PageId, number> {
    const goals = [...this.unseenPages(), ...this.unpickedChoices().map((choice) => choice.pageId)];
    const steps = new Map<PageId, number>([[goals[Math.floor(this.random() * goals.length)]!, 0]]);
    // The map keeps the order of adding, so this loop also visits the pages added on the way.
    for (const [goal, distance] of steps) {
      for (const from of this.waysTo.get(goal) ?? []) if (!steps.has(from)) steps.set(from, distance + 1);
    }
    return steps;
  }

  /** The choice that leads closest to the goal; one that nobody has picked yet comes first. */
  private towards(route: Map<PageId, number>, page: Page, choices: ActionView[]): ActionId {
    const links = pageLinks(page);
    const distance = (choice: ActionView) =>
      this.picked.has(choice.id) ? Math.min(...links.filter((link) => link.actionId === choice.id).map((link) => route.get(link.target) ?? Infinity)) : -1;
    const best = Math.min(...choices.map(distance));
    const candidates = choices.filter((choice) => distance(choice) === best);
    return candidates[Math.floor(this.random() * candidates.length)]!.id;
  }
}
