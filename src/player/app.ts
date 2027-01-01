import { Game, type CombatView, type GameView, type OfferView, type SetupChoice, type ShopView } from '../shared/engine/game.ts';
import { pageNeeds, type TestKit } from '../shared/engine/needs.ts';
import type { Notice, StrikeLog } from '../shared/engine/state.ts';
import type { CounterDef, CounterId, Effect, ItemDef, ItemId, NamedValue, PageId, ProfessionId, StartingKit, StatName, Story } from '../shared/format/types.ts';
import { NAME_LENGTH } from '../shared/format/placeholders.ts';
import { confirmDialog, h, openDialog, renderText } from '../shared/dom.ts';
import { newItems, panelFits, readBag, writeBag } from './bag.ts';
import { translator, type Translate } from './i18n/index.ts';
import { endingsFound } from './endings.ts';
import type { StoryPackage } from './loader.ts';
import { applyReading, readReading, TEXT_SIZES, writeReading } from './reading.ts';
import { Speech, spokenParts } from './speech.ts';
import { addEnding, clearSave, readEndings, readSave, writeSave } from './storage.ts';
import { applyTheme } from './themes.ts';

export interface PlayerOptions {
  /** If given, the player offers "other adventures" and calls this to leave the story. */
  onExit?: () => void;
  /** Overrides the story's visual style (handy for trying styles out). */
  theme?: string;
  /** Play-testing from the editor: nothing is saved, the title page is skipped, test tools appear. */
  preview?: boolean;
  /** Language of the player's own texts; normally the story's. The editor passes the author's. */
  language?: string;
  /** Play-testing from this page: the hero screen offers what the page asks about. */
  testPage?: PageId;
}

/** The hero screen's test settings, kept while the author clicks around on that screen. */
interface TestDraft {
  items: Map<ItemId, number>;
  counters: Map<CounterId, number>;
  /** Missing value: the hero's usual number. */
  stats: Map<StatName, number | undefined>;
  flags: { kind: 'did' | 'visited' | 'won'; id: string; on: boolean }[];
}

/**
 * The screens of one adventure: title page, hero creation, and the game itself.
 * Each screen is drawn from scratch from the game's `view()` after every command;
 * the stories are small, so this stays simple and fast enough.
 */
export class PlayerApp {
  private readonly root: HTMLElement;
  private readonly pkg: StoryPackage;
  private readonly story: Story;
  private readonly options: PlayerOptions;
  private readonly t: Translate;
  private readonly game: Game;
  private readonly reading = readReading();
  private readonly speech: Speech;
  private readonly bagSettings = readBag();
  /** What the bag held at the previous draw, to light up what has been added. */
  private shownItems: Map<ItemId, number> | undefined;
  /** Whether the game is on the screen (not the title page or the hero creation). */
  private playing = false;
  /** The page shown by the previous draw, to scroll up only when the page changes. */
  private shownPage: string | undefined;
  /** The ending reached for the first time just now, remembered because a page is drawn repeatedly. */
  private newEnding: PageId | undefined;
  /** What was typed as the hero's name, kept for the next game too. */
  private typedName: string | undefined;
  /** Only when play-testing from a page that asks about something. */
  private testDraft: TestDraft | undefined;

  constructor(root: HTMLElement, pkg: StoryPackage, options: PlayerOptions = {}) {
    this.root = root;
    this.pkg = pkg;
    this.story = pkg.story;
    this.options = options;
    this.t = translator(options.language ?? this.story.language);
    this.game = new Game(this.story);
    // The voice follows the story, not the buttons: a play-test may have them in another language.
    this.speech = new Speech(this.story.language, () => this.updateReadButton());
    window.addEventListener('resize', () => this.playing && this.fitBag());
    document.title = this.story.title;
    document.documentElement.lang = this.story.language;
    applyTheme(options.theme ?? this.story.theme);
    if (options.preview && options.testPage !== undefined) this.testDraft = this.makeTestDraft(options.testPage);
    if (options.preview) this.showSetup();
    else this.showTitle();
  }

  // ---- Title page -----------------------------------------------------------------

  private showTitle(): void {
    this.leaveGame();
    const { t, story } = this;
    const saved = this.options.preview ? undefined : readSave(story.id);
    const canContinue = saved !== undefined && new Game(story).restore(saved);
    const cover = this.pkg.assetUrl(story.cover);

    const startNew = async () => {
      if (canContinue && !(await confirmDialog(t('newGameConfirm'), t('yes'), t('no')))) return;
      this.showSetup();
    };
    this.draw(
      null,
      h(
        'article',
        { class: 'page title-page' },
        cover && h('figure', { class: 'page-image' }, h('img', { src: cover, alt: '' })),
        h('h1', null, story.title),
        story.author && h('p', { class: 'byline' }, t('author', { author: story.author })),
        story.description && h('div', { class: 'page-text' }, renderText(story.description)),
        !this.options.preview && this.endingsLine(),
        h('div', { class: 'divider' }),
        h(
          'nav',
          { class: 'actions' },
          canContinue &&
            h(
              'button',
              {
                class: 'action primary',
                onclick: () => {
                  this.game.restore(saved!);
                  this.showGame();
                },
              },
              t('continueGame'),
            ),
          h('button', { class: canContinue ? 'action' : 'action primary', onclick: startNew }, t('newGame')),
          h('button', { class: 'action', onclick: () => this.openReading() }, `🔎 ${t('reading')}`),
          this.options.onExit && h('button', { class: 'action', onclick: this.options.onExit }, t('otherAdventures')),
        ),
      ),
    );
  }

  // ---- Hero creation --------------------------------------------------------------

  private showSetup(profession?: ProfessionId, picked: ItemId[] = [], keepScroll = false): void {
    this.leaveGame();
    const { t, story } = this;
    const hasProfessions = story.professions.length > 0;
    const chosen = story.professions.find((p) => p.id === profession) ?? story.professions[0];
    const kit: StartingKit = chosen ?? story.hero;
    profession = chosen?.id;
    const toPick = Math.min(kit.choose?.count ?? 0, kit.choose?.from.length ?? 0);

    const usualName = story.heroName?.default.trim() || t('hero');
    // After a reload too, the next game starts with the name from the last one.
    this.typedName ??= this.game.state?.heroName;
    // Testing one page over and over, a screen only for the name would be in the way.
    const askName = story.heroName !== undefined && this.options.testPage === undefined;

    if (!hasProfessions && toPick === 0 && !this.testDraft && !askName) {
      this.startGame({ name: usualName });
      return;
    }
    const itemName = (id: ItemId) => this.game.index.items.get(id)?.name ?? id;
    const kitSummary = (k: StartingKit) => [
      h(
        'div',
        { class: 'stat-row' },
        this.stat('❤️', t('hp'), k.stats.hp),
        this.stat('⚔️', t('attack'), k.stats.attack),
        this.stat('🛡️', t('defense'), k.stats.defense),
      ),
      (k.items?.length ?? 0) > 0 &&
        h('p', { class: 'kit-items' }, k.items!.map((g) => itemName(g.item) + ((g.count ?? 1) > 1 ? ` ×${g.count}` : '')).join(', ')),
    ];
    const togglePick = (id: ItemId) => {
      const next = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
      // Picking one more than allowed replaces the oldest pick instead of doing nothing.
      this.showSetup(profession, next.slice(-toPick), true);
    };

    const begin = () => this.startGame({ profession, items: picked, name: this.typedName?.trim() || usualName });

    this.draw(
      null,
      h(
        'article',
        { class: 'page setup-page' },
        story.heroName && this.nameField(usualName, !hasProfessions && toPick === 0 && !this.testDraft ? begin : undefined),
        h('h2', null, hasProfessions ? t('chooseProfession') : t('yourHero')),
        hasProfessions
          ? h(
              'div',
              { class: 'cards' },
              story.professions.map((p) =>
                h(
                  'button',
                  {
                    class: 'card',
                    'aria-pressed': String(p.id === profession),
                    onclick: () => this.showSetup(p.id, [], true),
                  },
                  h('strong', { class: 'card-title' }, p.name),
                  p.description && h('span', { class: 'card-text' }, p.description),
                  kitSummary(p),
                ),
              ),
            )
          : h('div', { class: 'card static' }, kitSummary(kit)),
        toPick > 0 && h('h2', null, t('chooseItems', { count: toPick })),
        toPick > 0 &&
          h(
            'div',
            { class: 'cards' },
            kit.choose!.from.map((id) => {
              const def = this.game.index.items.get(id);
              return h(
                'button',
                { class: 'card', 'aria-pressed': String(picked.includes(id)), onclick: () => togglePick(id) },
                h('strong', { class: 'card-title' }, itemName(id)),
                def?.description && h('span', { class: 'card-text' }, def.description),
              );
            }),
          ),
        this.testDraft && this.testSection(this.testDraft),
        h('div', { class: 'divider' }),
        h(
          'nav',
          { class: 'actions' },
          h(
            'button',
            {
              class: 'action primary',
              disabled: picked.length < toPick,
              onclick: begin,
            },
            t('begin'),
          ),
        ),
      ),
      !keepScroll,
    );
  }

  /** "What is your name?" Typed text is kept, because the screen is drawn again with every tap on a card. */
  private nameField(usual: string, begin: (() => void) | undefined): HTMLElement {
    const { t } = this;
    const input = h('input', {
      type: 'text',
      maxlength: NAME_LENGTH,
      placeholder: usual,
      autocomplete: 'off',
      oninput: () => (this.typedName = input.value),
    });
    input.addEventListener('keydown', (event) => {
      // While composing, Enter only confirms an accented letter.
      if (event.key !== 'Enter' || event.isComposing) return;
      // With more to choose further down, Enter only puts the phone's keyboard away.
      if (begin) begin();
      else input.blur();
    });
    input.value = this.typedName ?? '';
    return h('label', { class: 'name-field' }, h('h2', null, t('yourName')), input);
  }

  private startGame(choice: SetupChoice): void {
    this.game.start(choice, undefined, this.testDraft && this.testKit(this.testDraft));
    this.shownPage = undefined;
    this.afterCommand();
  }

  // ---- Play-testing ---------------------------------------------------------------

  /** What the tested page asks about, ready to change. Undefined when it asks about nothing. */
  private makeTestDraft(pageId: PageId): TestDraft | undefined {
    const needs = pageNeeds(this.story, pageId);
    const draft: TestDraft = {
      items: new Map(needs.items),
      counters: new Map([...needs.counters].map(([id, value]) => [id, value ?? this.game.index.counters.get(id)?.start ?? 0])),
      stats: new Map(needs.stats),
      flags: [
        ...[...needs.did].map((id) => ({ kind: 'did' as const, id, on: true })),
        ...[...needs.visited].map((id) => ({ kind: 'visited' as const, id, on: true })),
        ...[...needs.won].map((id) => ({ kind: 'won' as const, id, on: true })),
      ],
    };
    // Only things the story still has: a deleted item cannot be given.
    for (const id of draft.items.keys()) if (!this.game.index.items.has(id)) draft.items.delete(id);
    for (const id of draft.counters.keys()) if (!this.game.index.counters.has(id)) draft.counters.delete(id);
    const empty = draft.items.size + draft.counters.size + draft.stats.size + draft.flags.length === 0;
    return empty ? undefined : draft;
  }

  private testKit(draft: TestDraft): TestKit {
    const on = (kind: TestDraft['flags'][number]['kind']) => draft.flags.filter((f) => f.kind === kind && f.on).map((f) => f.id);
    return {
      items: Object.fromEntries(draft.items),
      counters: Object.fromEntries(draft.counters),
      stats: Object.fromEntries([...draft.stats].filter(([, value]) => value !== undefined)),
      did: on('did'),
      visited: on('visited'),
      won: on('won'),
    };
  }

  private pageName(id: PageId): string {
    const page = this.game.index.pages.get(id);
    return page ? page.title || '?' : id;
  }

  private actionName(id: string): string {
    for (const page of this.story.pages) {
      const action = page.actions.find((a) => a.id === id);
      if (action) return `${page.title || '?'}: ${action.label}`;
    }
    return id;
  }

  /** A number field that reports a whole number (or undefined when emptied). */
  private numberField(label: string, value: number | undefined, onChange: (value: number | undefined) => void, placeholder?: string): HTMLElement {
    const input = h('input', { type: 'number', step: '1', value: value === undefined ? '' : String(value), placeholder: placeholder ?? '' });
    input.addEventListener('change', () => {
      const parsed = Number.parseInt(input.value, 10);
      onChange(Number.isFinite(parsed) ? parsed : undefined);
    });
    return h('label', { class: 'test-row' }, h('span', null, label), input);
  }

  /** On the hero screen: what the tested page asks about. */
  private testSection(draft: TestDraft): HTMLElement {
    const { t } = this;
    const index = this.game.index;
    return h(
      'section',
      { class: 'test-kit' },
      h('h2', null, t('testTitle')),
      h('p', { class: 'muted' }, t('testIntro')),
      [...draft.items].map(([id, count]) =>
        this.numberField(`🎒 ${index.items.get(id)?.name ?? id}`, count, (value) => draft.items.set(id, Math.max(0, value ?? 0))),
      ),
      [...draft.counters].map(([id, value]) => {
        const def = index.counters.get(id);
        return this.numberField(`${def?.icon ?? ''} ${def?.name ?? id}`.trim(), value, (next) => draft.counters.set(id, next ?? def?.start ?? 0));
      }),
      [...draft.stats].map(([stat, value]) => this.numberField(t(stat), value, (next) => draft.stats.set(stat, next), t('testAsUsual'))),
      draft.flags.map((flag) => {
        const box = h('input', { type: 'checkbox' });
        box.checked = flag.on;
        box.addEventListener('change', () => (flag.on = box.checked));
        const name = flag.kind === 'did' ? this.actionName(flag.id) : this.pageName(flag.id);
        const text = flag.kind === 'did' ? t('testDid', { name }) : flag.kind === 'visited' ? t('testVisited', { name }) : t('testWon', { name });
        return h('label', { class: 'test-row test-flag' }, box, h('span', null, text));
      }),
    );
  }

  /** The 🛠 dialog during a play-test: change the hero and the world right away. */
  private openTestTools(): void {
    const { t } = this;
    const game = this.game;
    const dialog = openDialog('dialog sheet', () => []);
    const body = dialog.firstElementChild!;
    const apply = (effect: Effect) => {
      if (!game.testEffect(effect)) return;
      this.afterCommand();
      fill();
    };
    const fill = () => {
      const view = game.view();
      const state = game.state;
      const pageSelect = h(
        'select',
        null,
        this.story.pages.map((page) => h('option', { value: page.id, selected: page.id === view.page.id }, page.title || '?')),
      );
      body.replaceChildren(
        h('h3', null, `🛠 ${t('testTools')}`),
        h('p', { class: 'muted' }, t('testToolsIntro')),
        view.combat && !view.combat.outcome ?
          h(
            'div',
            { class: 'actions' },
            h(
              'button',
              {
                class: 'action',
                onclick: () => {
                  if (!game.testWinFight()) return;
                  this.afterCommand();
                  dialog.close();
                },
              },
              `⚔️ ${t('testWinFight')}`,
            ),
          ) : '',
        h(
          'div',
          { class: 'test-kit' },
          this.numberField(`❤️ ${t('hp')}`, state.stats.hp, (value) => {
            if (value === undefined) return;
            // Above the maximum, raise the maximum too, or the hit points would be cut back.
            if (value > state.stats.maxHp) game.testEffect({ type: 'setStat', stat: 'maxHp', to: value });
            apply({ type: 'setStat', stat: 'hp', to: value });
          }),
          (['attack', 'defense'] as const).map((stat) =>
            this.numberField(`${stat === 'attack' ? '⚔️' : '🛡️'} ${t(stat)}`, state.stats[stat], (value) => {
              if (value !== undefined) apply({ type: 'setStat', stat, to: value });
            }),
          ),
          view.counters.map(({ def, value }) =>
            this.numberField(`${def.icon ?? ''} ${def.name}`.trim(), value, (next) => {
              if (next !== undefined) apply({ type: 'setCounter', counter: def.id, to: next });
            }),
          ),
        ),
        this.story.items.length > 0 ? h('h4', null, t('testItems')) : '',
        this.story.items.length === 0 ? '' :
          h(
            'ul',
            { class: 'test-items' },
            this.story.items.map((def) => {
              const count = state.items[def.id] ?? 0;
              return h(
                'li',
                { class: 'test-row' },
                h('span', null, def.name || '?'),
                h('button', { class: 'action small', 'aria-label': `− ${def.name}`, disabled: count === 0, onclick: () => apply({ type: 'takeItem', item: def.id }) }, '−'),
                h('strong', { class: 'test-count' }, count),
                h('button', { class: 'action small', 'aria-label': `+ ${def.name}`, onclick: () => apply({ type: 'giveItem', item: def.id }) }, '+'),
              );
            }),
          ),
        h(
          'div',
          { class: 'test-row' },
          h('span', null, t('testGoTo')),
          pageSelect,
          h(
            'button',
            {
              class: 'action small',
              onclick: () => {
                if (!game.testEffect({ type: 'goto', page: pageSelect.value })) return;
                this.afterCommand();
                dialog.close();
              },
            },
            t('testGo'),
          ),
        ),
        h('div', { class: 'dialog-buttons' }, h('button', { class: 'action', onclick: () => dialog.close() }, t('close'))),
      );
    };
    fill();
  }

  // ---- The game -------------------------------------------------------------------

  /** Called after every game command: save first, then draw. */
  private afterCommand(): void {
    if (!this.options.preview) writeSave(this.game.state);
    this.showGame();
  }

  /** `silent`: only the looks have changed, so there is nothing new to read aloud. */
  private showGame(silent = false): void {
    const view = this.game.view();
    // Testing in the editor is not playing: it must not use up the author's own endings.
    if (view.status === 'ending' && !this.options.preview && addEnding(this.story.id, view.page.id)) this.newEnding = view.page.id;
    const image = this.pkg.assetUrl(view.page.image);
    const newPage = view.page.id !== this.shownPage;
    this.shownPage = view.page.id;
    this.playing = true;
    const items = new Map(view.items.map((item) => [item.def.id, item.count]));
    const added = newItems(this.shownItems, items);
    this.shownItems = items;
    const oldBag = this.root.querySelector('.bag-panel, .bag-strip');
    const scroll = { top: oldBag?.scrollTop ?? 0, left: oldBag?.scrollLeft ?? 0 };

    this.draw(
      this.hud(view),
      h(
        'article',
        { class: newPage ? 'page page-enter' : 'page' },
        image && h('figure', { class: 'page-image' }, h('img', { src: image, alt: '' })),
        view.page.title && h('h2', { class: 'page-title' }, view.page.title),
        h('div', { class: 'page-text lead' }, view.texts.flatMap(renderText)),
        // Above the log, so that the shelf does not move away under the finger with every purchase.
        view.shop && this.shop(view.shop),
        // Everything that happened on this page, so a conversation stays readable.
        view.log.length > 0 &&
          h(
            'ul',
            { class: 'notices' },
            view.log.flatMap((entry) => [
              entry.choice !== undefined && h('li', { class: 'notice-choice' }, `➤ ${entry.choice}`),
              // Only a die rolled just now rolls on the screen.
              ...entry.notices.map((n) => this.notice(n, view.notices.includes(n))),
            ]),
          ),
        view.combat && this.combat(view, view.combat),
        (view.status === 'playing' || view.status === 'moving') && h('div', { class: 'divider' }),
        view.status === 'moving' &&
          h(
            'nav',
            { class: 'actions' },
            h('button', { class: 'action primary', onclick: () => this.run(() => this.game.moveOn()) }, `${this.t('next')} ➜`),
          ),
        view.actions.length > 0 &&
          h(
            'nav',
            { class: 'actions' },
            view.actions.map((action) =>
              h(
                'button',
                { class: 'action', disabled: !action.enabled, onclick: () => this.run(() => this.game.act(action.id)) },
                h('span', null, action.label, action.hint && h('small', { class: 'hint' }, action.hint)),
              ),
            ),
          ),
        (view.status === 'ending' || view.status === 'deadEnd' || view.status === 'dead') && this.finale(view),
      ),
      newPage,
    );
    this.updateBag(added, scroll);
    // On the same page the log grows; keep the newest line on screen (phones).
    // Not while shopping: the shelf shows the result itself, and it should stay where it is.
    const last = view.notices.at(-1)?.kind;
    if (!newPage && last !== 'bought' && last !== 'sold') this.root.querySelector('.notices > :last-child')?.scrollIntoView({ block: 'nearest' });

    if (silent) return;
    if (newPage) this.speech.stop();
    if (!this.reading.aloud) return;
    const parts = spokenParts(view, !newPage);
    // A round of a fight says nothing new; let the voice finish the page.
    if (parts.length > 0) this.speech.speak(parts);
  }

  private leaveGame(): void {
    this.playing = false;
    // The same page shown later is new again.
    this.shownPage = undefined;
    this.shownItems = undefined;
    this.speech.stop();
  }

  private updateReadButton(): void {
    const button = this.root.querySelector('.read-button');
    if (!button) return;
    const label = this.t(this.speech.speaking ? 'readStop' : 'readAgain');
    button.textContent = this.speech.speaking ? '⏹️' : '🔊';
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
  }

  private run(command: () => boolean): void {
    if (command()) this.afterCommand();
  }

  private hud(view: GameView): HTMLElement {
    const { t } = this;
    const itemCount = view.items.reduce((sum, item) => sum + item.count, 0);
    return h(
      'header',
      { class: 'hud' },
      h('button', { class: 'icon-button', 'aria-label': t('menu'), title: t('menu'), onclick: () => this.openMenu() }, '☰'),
      h(
        'div',
        { class: 'hud-stats' },
        h(
          'span',
          { class: 'stat', title: t('hp') },
          h('span', { 'aria-hidden': 'true' }, '❤️'),
          this.bar(view.hero.hp, view.hero.maxHp, 'hp'),
          h('span', { 'aria-label': t('hp') }, `${view.hero.hp}/${view.hero.maxHp}`),
        ),
        this.stat('⚔️', t('attack'), view.hero.attack),
        this.stat('🛡️', t('defense'), view.hero.defense),
        view.counters.filter((c) => c.def.show).map((c) => this.stat(c.def.icon ?? '', c.def.name, c.value)),
      ),
      this.reading.aloud &&
        this.speech.available &&
        h(
          'button',
          {
            class: 'icon-button read-button',
            'aria-label': t(this.speech.speaking ? 'readStop' : 'readAgain'),
            title: t(this.speech.speaking ? 'readStop' : 'readAgain'),
            onclick: () => (this.speech.speaking ? this.speech.stop() : this.speech.speak(spokenParts(this.game.view(), false))),
          },
          this.speech.speaking ? '⏹️' : '🔊',
        ),
      this.options.preview &&
        h('button', { class: 'icon-button', 'aria-label': t('testTools'), title: t('testTools'), onclick: () => this.openTestTools() }, '🛠'),
      h(
        'button',
        { class: 'icon-button bag-button', 'aria-label': t('bag'), title: t('bag'), onclick: () => this.toggleBag() },
        '🎒',
        itemCount > 0 && h('span', { class: 'badge' }, itemCount),
      ),
    );
  }

  private stat(icon: string, label: string, value: number): HTMLElement {
    return h(
      'span',
      { class: 'stat', title: label },
      icon ? h('span', { 'aria-hidden': 'true' }, icon) : h('span', { class: 'stat-label' }, label),
      h('span', { 'aria-label': label }, value),
    );
  }

  private bar(value: number, max: number, kind: 'hp' | 'enemy'): HTMLElement {
    const percent = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
    const fill = h('span');
    fill.style.width = `${percent}%`;
    return h('span', { class: `bar bar-${kind}` }, fill);
  }

  /** A dice check with its whole sum: "4 + 3 ⚔️ Attack = 7, you need 8. Not enough." */
  private diceCheck(check: Extract<Notice, { kind: 'diceCheck' }>, fresh: boolean): HTMLElement {
    const { t } = this;
    const { roll, add, bonus, need, success } = check;
    return h(
      'li',
      { class: `notice dice-check notice-${success ? 'good' : 'bad'}` },
      h('span', { 'aria-hidden': 'true' }, '🎲'),
      h('span', { class: fresh ? 'die' : 'die still' }, roll),
      add && h('span', null, `${bonus < 0 ? '−' : '+'} ${[Math.abs(bonus), this.valueName(add)].join(' ').trim()} = `, h('strong', null, roll + bonus)),
      h('span', null, `(${t('checkNeed', { need })})`),
      h('strong', { class: 'dice-result' }, t(success ? 'checkSuccess' : 'checkFail')),
    );
  }

  private valueName(value: NamedValue): string {
    // A story written by hand may have a plain number here: it has no name.
    if (typeof value !== 'object') return '';
    if ('stat' in value) return `${{ hp: '❤️', maxHp: '❤️', attack: '⚔️', defense: '🛡️' }[value.stat] ?? ''} ${this.t(value.stat)}`.trim();
    if ('itemCount' in value) return this.game.index.items.get(value.itemCount)?.name ?? '';
    const def = this.game.index.counters.get(value.counter);
    return `${def?.icon ?? ''} ${def?.name ?? ''}`.trim();
  }

  private notice(notice: Notice, fresh = false): HTMLElement {
    const { t } = this;
    const index = this.game.index;
    const signed = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);
    const itemText = (id: ItemId, count = 1) => (index.items.get(id)?.name ?? id) + (count > 1 ? ` ×${count}` : '');
    let text: string;
    let tone = 'neutral';
    switch (notice.kind) {
      case 'itemGained':
        text = t('itemGained', { item: itemText(notice.item, notice.count) });
        tone = 'good';
        break;
      case 'itemLost':
        text = t('itemLost', { item: itemText(notice.item, notice.count) });
        break;
      case 'itemUsed':
        text = t('itemUsed', { item: itemText(notice.item) });
        break;
      case 'bought':
      case 'sold': {
        const def = index.counters.get(notice.counter);
        const sum = def && notice.price > 0 ? ` (${notice.kind === 'bought' ? '−' : '+'}${this.money(def, notice.price)})` : '';
        text = t(notice.kind, { item: itemText(notice.item) }) + sum;
        tone = 'good';
        break;
      }
      case 'statChanged':
        text = `${t(notice.stat)} ${signed(notice.by)}`;
        tone = notice.by > 0 ? 'good' : 'bad';
        break;
      case 'counterChanged': {
        const def = index.counters.get(notice.counter);
        text = `${def?.icon ?? ''} ${def?.name ?? notice.counter} ${signed(notice.by)}`.trim();
        tone = notice.by > 0 ? 'good' : 'bad';
        break;
      }
      case 'diceCheck':
        return this.diceCheck(notice, fresh);
      case 'message':
        text = notice.text;
        break;
      case 'brokenLink':
        text = t('brokenLink');
        tone = 'bad';
        break;
    }
    return h('li', { class: `notice notice-${tone}` }, text);
  }

  /** "8 💰", or "8 Gold" for money without a symbol. */
  private money(def: CounterDef, amount: number): string {
    return `${amount} ${def.icon || def.name}`.trim();
  }

  /** The shelf with goods, and under it what the hero can sell here. */
  private shop(shop: ShopView): HTMLElement | false {
    const { t } = this;
    const { counter, goods, wants } = shop;
    if (goods.length === 0 && wants.length === 0) return false;
    const list = (offers: OfferView[], kind: 'buy' | 'sell') =>
      h(
        'ul',
        { class: 'bag-items' },
        offers.map((offer) => {
          const { def, price } = offer;
          const notes = [
            offer.left === 0 ? t('soldOut') : offer.left !== undefined && t('stockLeft', { n: offer.left }),
            offer.left !== 0 && offer.missing !== undefined && t('moneyMissing', { price: this.money(counter, offer.missing) }),
            offer.owned > 0 && t('inBag', { n: offer.owned }),
          ].filter(Boolean);
          const label = t(kind === 'buy' ? 'buyItem' : 'sellItem', { item: def.name });
          const sum = price === 0 ? t('free') : `${kind === 'sell' ? '+' : ''}${this.money(counter, price)}`;
          return this.itemRow(
            def,
            'bag-item',
            notes.length > 0 && h('span', { class: 'offer-notes' }, notes.join(' · ')),
            h(
              'button',
              {
                class: 'action small offer-price',
                'data-offer': `${kind}:${def.id}`,
                'aria-label': `${label}, ${sum}`,
                title: label,
                disabled: !offer.enabled,
                onclick: () => this.trade(kind, def.id),
              },
              sum,
            ),
          );
        }),
      );
    return h(
      'section',
      { class: 'shop' },
      h('div', { class: 'shop-head' }, h('h3', null, t(goods.length > 0 ? 'forSale' : 'youCanSell')), h('span', { class: 'shop-money', title: counter.name }, t('youHave', { price: this.money(counter, shop.money) }))),
      goods.length > 0 && list(goods, 'buy'),
      goods.length > 0 && wants.length > 0 && h('h4', null, t('youCanSell')),
      wants.length > 0 && list(wants, 'sell'),
    );
  }

  private trade(kind: 'buy' | 'sell', id: ItemId): void {
    this.run(() => (kind === 'buy' ? this.game.buy(id) : this.game.sell(id)));
    // The page was drawn anew; somebody using the keyboard goes on where they were.
    this.root.querySelector<HTMLElement>(`[data-offer="${CSS.escape(`${kind}:${id}`)}"]`)?.focus({ preventScroll: true });
  }

  private combat(view: GameView, combat: CombatView): HTMLElement {
    const { t } = this;
    const enemyImage = this.pkg.assetUrl(combat.enemy.image);
    const strikeLine = (who: string, s: StrikeLog) =>
      h(
        'div',
        { class: 'strike' },
        h('span', { class: 'strike-who' }, who),
        h('span', { class: 'die', 'aria-label': String(s.roll) }, s.roll),
        h('span', { class: 'strike-math' }, `+ ${s.attack} − ${s.defense}`),
        h('span', { class: s.damage > 0 ? 'strike-result hit' : 'strike-result' }, '→ ', s.damage > 0 ? t('hit', { n: s.damage }) : t('noDamage')),
      );
    return h(
      'section',
      { class: 'combat' },
      h('h3', null, t('fight')),
      h(
        'div',
        { class: 'fighters' },
        h(
          'div',
          { class: 'fighter' },
          h('strong', null, view.hero.name ?? view.hero.profession?.name ?? t('you')),
          this.bar(view.hero.hp, view.hero.maxHp, 'hp'),
          h('span', null, `❤️ ${view.hero.hp}/${view.hero.maxHp}`),
          h('span', { class: 'fighter-stats' }, `⚔️ ${view.hero.attack}  🛡️ ${view.hero.defense}`),
        ),
        h('div', { class: 'versus', 'aria-hidden': 'true' }, '⚔️'),
        h(
          'div',
          { class: 'fighter' },
          enemyImage && h('img', { class: 'enemy-image', src: enemyImage, alt: '' }),
          h('strong', null, combat.enemy.name),
          this.bar(combat.enemyHp, combat.enemy.hp, 'enemy'),
          h('span', null, `❤️ ${combat.enemyHp}/${combat.enemy.hp}`),
          h('span', { class: 'fighter-stats' }, `⚔️ ${combat.enemy.attack}  🛡️ ${combat.enemy.defense}`),
        ),
      ),
      combat.last &&
        h(
          'div',
          { class: 'round-log', 'aria-live': 'polite' },
          h('div', { class: 'round-number' }, t('round', { n: combat.round })),
          strikeLine(t('you'), combat.last.hero),
          combat.last.enemy && strikeLine(combat.enemy.name, combat.last.enemy),
        ),
      combat.outcome && h('p', { class: `combat-outcome ${combat.outcome}` }, t(combat.outcome === 'win' ? 'fightWon' : 'fightLost')),
      h(
        'nav',
        { class: 'actions' },
        combat.outcome
          ? h('button', { class: 'action primary', onclick: () => this.run(() => this.game.finishCombat()) }, t('next'))
          : h(
              'button',
              { class: 'action primary', onclick: () => this.run(() => this.game.fightRound()) },
              t(combat.round === 0 ? 'rollDice' : 'nextRound'),
            ),
        combat.canFlee && h('button', { class: 'action', onclick: () => this.run(() => this.game.flee()) }, t('flee')),
      ),
    );
  }

  /** "You found 2 of 5 endings." Nothing before the first one, so it does not give the story away. */
  private endingsLine(page?: PageId): HTMLElement | false {
    const { t } = this;
    const count = endingsFound(this.story, readEndings(this.story.id));
    if (!count || count.found === 0) return false;
    const text = count.found === count.total ? `🏆 ${t('endingsAll', { total: count.total })}` : t('endingsSome', { found: count.found, total: count.total });
    return h('p', { class: 'endings-found' }, page !== undefined && page === this.newEnding && h('strong', null, `✨ ${t('endingNew')} `), text);
  }

  /** The block under the last page: the end of the story, or the hero's death. */
  private finale(view: GameView): HTMLElement {
    const { t } = this;
    const dead = view.status === 'dead';
    const title = dead
      ? t('deadTitle')
      : view.page.ending === 'victory'
        ? t('victory')
        : view.page.ending === 'defeat'
          ? t('defeat')
          : t('theEnd');
    return h(
      'section',
      { class: `finale finale-${dead ? 'dead' : (view.page.ending ?? 'neutral')}` },
      h('div', { class: 'divider' }),
      h('h3', null, title),
      dead && h('p', null, t(view.canGoBack ? 'deadGoBackText' : 'deadText')),
      view.status === 'deadEnd' && h('p', null, t('deadEnd')),
      view.status === 'ending' && !this.options.preview && this.endingsLine(view.page.id),
      h(
        'nav',
        { class: 'actions' },
        view.canGoBack && h('button', { class: 'action primary', onclick: () => this.run(() => this.game.goBack()) }, `↩ ${t('goBack')}`),
        h(
          'button',
          { class: view.canGoBack ? 'action' : 'action primary', onclick: () => this.restart() },
          t(view.canGoBack ? 'restart' : dead ? 'tryAgain' : 'playAgain'),
        ),
        this.options.onExit && h('button', { class: 'action', onclick: this.options.onExit }, t('otherAdventures')),
      ),
    );
  }

  private restart(): void {
    this.newEnding = undefined;
    if (!this.options.preview) clearSave(this.story.id);
    this.showSetup();
  }

  // ---- Dialogs --------------------------------------------------------------------

  private toggleBag(): void {
    const kind = panelFits() ? 'panel' : 'strip';
    this.bagSettings[kind] = !this.bagSettings[kind];
    writeBag(this.bagSettings);
    this.updateBag();
  }

  /** After the window or the letters change size: swaps the panel and the strip when needed. */
  private fitBag(): void {
    const button = this.root.querySelector<HTMLElement>('.bag-button');
    if (button?.dataset.kind !== (panelFits() ? 'panel' : 'strip')) this.updateBag();
    else this.measureHud();
  }

  /**
   * Draws the panel or the strip, whichever fits, if the reader wants it. Separate from the rest
   * of the screen, so that showing the bag does not move the page or roll the dice again.
   */
  private updateBag(added: ReadonlySet<ItemId> = new Set(), scroll = { top: 0, left: 0 }): void {
    const { t } = this;
    const hud = this.root.querySelector('.hud')!;
    const book = this.root.querySelector('.book')!;
    const button = this.root.querySelector<HTMLElement>('.bag-button')!;
    const kind = panelFits() ? 'panel' : 'strip';
    const open = this.bagSettings[kind];
    this.root.querySelector('.bag-panel, .bag-strip')?.remove();
    button.dataset.kind = kind;
    button.setAttribute('aria-expanded', String(open));
    book.classList.toggle('with-bag', open && kind === 'panel');

    if (open) {
      const view = this.game.view();
      const bag =
        kind === 'panel'
          ? h(
              'aside',
              { class: 'bag-panel', 'aria-label': t('bag') },
              h('h3', null, t('bag')),
              // The rest of the hero's numbers is in the status bar all the time.
              h(
                'div',
                { class: 'stat-row' },
                this.heroLabel(view),
                view.counters.filter((c) => !c.def.show).map((c) => this.stat(c.def.icon ?? '', c.def.name, c.value)),
              ),
              this.bagItems(view, (id) => this.run(() => this.game.useItem(id)), added),
            )
          : h(
              'div',
              { class: 'bag-strip', role: 'group', 'aria-label': t('bag') },
              view.items.length === 0
                ? h('button', { class: 'bag-chip', onclick: () => this.openBag() }, t('bagEmpty'))
                : view.items.map((item) => {
                    const image = this.pkg.assetUrl(item.def.image);
                    return h(
                      'button',
                      { class: added.has(item.def.id) ? 'bag-chip added' : 'bag-chip', onclick: () => this.openBag() },
                      image && h('img', { src: image, alt: '' }),
                      item.def.name,
                      item.count > 1 && ` ×${item.count}`,
                    );
                  }),
            );
      (kind === 'panel' ? book : hud).append(bag);
      bag.scrollTo(scroll);
      // Show what has just been added, without moving the page (as scrollIntoView could).
      const fresh = bag.querySelector('.added');
      if (fresh) {
        const outer = bag.getBoundingClientRect();
        const inner = fresh.getBoundingClientRect();
        if (inner.left < outer.left || inner.right > outer.right) bag.scrollLeft += inner.left - outer.left;
        if (inner.top < outer.top || inner.bottom > outer.bottom) bag.scrollTop += inner.top - outer.top;
      }
    }
    this.measureHud();
  }

  /** The panel stays right under the status bar, which is taller when it has many counters. */
  private measureHud(): void {
    const hud = this.root.querySelector<HTMLElement>('.hud');
    if (hud) this.root.style.setProperty('--hud-height', `${hud.offsetHeight}px`);
  }

  /** One item in the bag or in a shop: picture, name with bonuses, description, and what is given on top. */
  private itemRow(def: ItemDef, className: string, note: HTMLElement | false, button: HTMLElement | false, count = 1): HTMLElement {
    const image = this.pkg.assetUrl(def.image);
    const bonus = (['attack', 'defense'] as const)
      .filter((stat) => def.bonus?.[stat])
      .map((stat) => `${stat === 'attack' ? '⚔️' : '🛡️'} ${def.bonus![stat]! > 0 ? '+' : '−'}${Math.abs(def.bonus![stat]!)}`)
      .join('  ');
    return h(
      'li',
      { class: className },
      image && h('img', { src: image, alt: '' }),
      h(
        'div',
        { class: 'bag-item-text' },
        h('strong', null, def.name, count > 1 && ` ×${count}`, bonus && h('span', { class: 'bonus' }, bonus)),
        def.description && h('span', { class: 'muted' }, def.description),
        note,
      ),
      button,
    );
  }

  /** "Robin, Knight", or whichever of the two the story has. */
  private heroLabel({ hero }: GameView): HTMLElement | false {
    const label = [hero.name, hero.profession?.name].filter(Boolean).join(', ');
    return label !== '' && h('strong', { class: 'hero-label' }, label);
  }

  private bagItems(view: GameView, use: (id: ItemId) => void, added: ReadonlySet<ItemId> = new Set()): HTMLElement {
    const { t } = this;
    if (view.items.length === 0) return h('p', { class: 'muted' }, t('bagEmpty'));
    return h(
      'ul',
      { class: 'bag-items' },
      view.items.map((item) =>
        this.itemRow(
          item.def,
          added.has(item.def.id) ? 'bag-item added' : 'bag-item',
          false,
          item.usable && h('button', { class: 'action small', onclick: () => use(item.def.id) }, t('use')),
          item.count,
        ),
      ),
    );
  }

  /** The whole bag in a dialog, opened from the strip. */
  private openBag(): void {
    const { t } = this;
    const dialog = openDialog('dialog sheet', () => []);
    const body = dialog.firstElementChild!;
    const use = (id: ItemId) => {
      const page = this.game.state.pageId;
      if (!this.game.useItem(id)) return;
      this.afterCommand();
      // Stay in the bag unless using the item changed the scene.
      if (this.game.state.over || this.game.state.pageId !== page) dialog.close();
      else fill();
    };
    const fill = () => {
      const view = this.game.view();
      body.replaceChildren(
        h('h3', null, t('bag')),
        h(
          'div',
          { class: 'stat-row' },
          this.heroLabel(view),
          this.stat('❤️', t('hp'), view.hero.hp),
          this.stat('⚔️', t('attack'), view.hero.attack),
          this.stat('🛡️', t('defense'), view.hero.defense),
          view.counters.map((c) => this.stat(c.def.icon ?? '', c.def.name, c.value)),
        ),
        this.bagItems(view, use),
        h('div', { class: 'dialog-buttons' }, h('button', { class: 'action', onclick: () => dialog.close() }, t('close'))),
      );
    };
    fill();
  }

  /** Text size, letters and reading aloud. Changes show at once, in the dialog and behind it. */
  private openReading(): void {
    const { t, reading, speech } = this;
    const change = (part: Partial<typeof reading>) => {
      Object.assign(reading, part);
      writeReading(reading);
      applyReading(reading);
      // Larger letters may leave no room for the panel.
      if (this.playing) this.fitBag();
    };
    /** Buttons of which one is chosen. */
    const oneOf = <T,>(label: string, options: { value: T; text: string; name?: string; class?: string }[], chosen: T, pick: (value: T) => void) => {
      const buttons = options.map((option) =>
        h(
          'button',
          {
            class: `action small ${option.class ?? ''}`,
            'aria-label': option.name,
            'aria-pressed': String(option.value === chosen),
            onclick: () => {
              pick(option.value);
              buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(options[i] === option)));
            },
          },
          option.text,
        ),
      );
      return h('div', { class: 'reading-row', role: 'group', 'aria-label': label }, h('span', null, label), buttons);
    };
    const sizes = oneOf(
      t('textSize'),
      TEXT_SIZES.map((value) => ({ value: value as number, text: 'A', name: `${value} %` })),
      reading.size,
      (size) => change({ size }),
    );
    // Each button shows its size compared with the others.
    sizes.querySelectorAll('button').forEach((button, i) => (button.style.fontSize = `${TEXT_SIZES[i]! / 100}em`));

    const aloud = h('input', {
      type: 'checkbox',
      checked: reading.aloud,
      onchange: () => {
        change({ aloud: aloud.checked });
        if (!aloud.checked) speech.stop();
        if (!this.playing) return;
        this.showGame(true);
        if (aloud.checked) speech.speak(spokenParts(this.game.view(), false));
      },
    });
    const noVoice = h('p', { class: 'muted' }, t('noVoice'));
    const checkVoice = () => {
      noVoice.hidden = speech.available;
      aloud.disabled = !speech.available;
    };
    checkVoice();
    // The list of voices may arrive a moment later.
    window.speechSynthesis?.addEventListener('voiceschanged', checkVoice);

    const dialog = openDialog('dialog', (d) => [
      h('h3', null, t('reading')),
      sizes,
      oneOf(
        t('letters'),
        [
          { value: false, text: t('lettersUsual') },
          { value: true, text: t('lettersEasy'), class: 'easy-letters' },
        ],
        reading.easyFont,
        (easyFont) => change({ easyFont }),
      ),
      h('label', { class: 'reading-row' }, aloud, h('span', null, `🔊 ${t('readAloud')}`)),
      noVoice,
      h('div', { class: 'dialog-buttons' }, h('button', { class: 'action primary', onclick: () => d.close() }, t('close'))),
    ]);
    dialog.addEventListener('close', () => window.speechSynthesis?.removeEventListener('voiceschanged', checkVoice));
  }

  /** Everything the player has read in this game, to read again. */
  private openJourney(): void {
    const { t, game } = this;
    const fightText = { win: t('fightWon'), lose: t('fightLost'), fled: t('fightFled') };
    const dialog = openDialog('dialog journey', (d) => [
      h('h3', null, `📜 ${t('journey')}`),
      h(
        'ol',
        { class: 'journey-pages' },
        game.journey().map((entry) => {
          // The page may be gone when the author changed the story since.
          const page = game.index.pages.get(entry.page);
          const enemy = page?.combat?.enemy.name;
          return h(
            'li',
            null,
            page?.title && h('h4', null, page.title),
            h('div', { class: 'page-text' }, Object.values(entry.texts).flatMap(renderText)),
            (entry.fight || entry.log?.length || entry.choice) &&
              h(
                'ul',
                { class: 'notices' },
                entry.fight && h('li', { class: 'notice' }, `⚔️ ${enemy ? `${enemy}: ` : ''}${fightText[entry.fight]}`),
                entry.log?.flatMap((line) => [line.choice && h('li', { class: 'notice-choice' }, `➤ ${line.choice}`), ...line.notices.map((n) => this.notice(n))]),
                entry.choice && h('li', { class: 'notice-choice' }, `➤ ${entry.choice}`),
              ),
          );
        }),
      ),
      h('div', { class: 'dialog-buttons' }, h('button', { class: 'action primary', onclick: () => d.close() }, t('close'))),
    ]);
    // The newest page is what the player wants to go on from.
    dialog.scrollTop = dialog.scrollHeight;
  }

  private openMenu(): void {
    const { t } = this;
    openDialog('dialog', (dialog) => [
      h('h3', null, this.story.title),
      h(
        'nav',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'action',
            onclick: () => {
              dialog.close();
              this.openJourney();
            },
          },
          `📜 ${t('journey')}`,
        ),
        h(
          'button',
          {
            class: 'action',
            onclick: () => {
              dialog.close();
              this.openReading();
            },
          },
          `🔎 ${t('reading')}`,
        ),
        h(
          'button',
          {
            class: 'action',
            onclick: async () => {
              dialog.close();
              if (await confirmDialog(t('restartConfirm'), t('yes'), t('no'))) this.restart();
            },
          },
          t('restart'),
        ),
        h(
          'button',
          {
            class: 'action',
            onclick: () => {
              dialog.close();
              this.showTitle();
            },
          },
          t('toTitle'),
        ),
        this.options.onExit && h('button', { class: 'action', onclick: this.options.onExit }, t('otherAdventures')),
        h('button', { class: 'action primary', onclick: () => dialog.close() }, t('close')),
      ),
    ]);
  }

  // ---- Drawing --------------------------------------------------------------------

  private draw(header: HTMLElement | null, page: HTMLElement, scrollToTop = true): void {
    this.root.replaceChildren(...(header ? [header] : []), h('main', { class: 'book' }, page));
    if (scrollToTop) window.scrollTo(0, 0);
  }
}
