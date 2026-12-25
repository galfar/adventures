import { h, openDialog } from '../shared/dom.ts';
import type { PageId, Story } from '../shared/format/types.ts';
import type { EditorContext } from './context.ts';
import { findPage } from './ops.ts';
import { RobotTest, type RobotReport } from './robots.ts';

/** Shows the robot play-test: a progress bar while the robots play, then the report. */

/** The robots play in short slices, so that the page keeps responding. */
const SLICE_MS = 25;
/** A huge story, or one full of circles, gets fewer robots instead of a long wait. */
const LIMIT_MS = 10_000;
/** Longer lists of deadly places are cut; the first ones are what to fix. */
const DEADLY_SHOWN = 5;

const ENDING_ICON = { victory: '🏆', defeat: '💀', neutral: '🔚' };

/** `parent` is the play-test dialog; it closes too when a page from the report is opened. */
export function openRobots(ctx: EditorContext, parent: HTMLDialogElement): void {
  const { t, story } = ctx;
  const dialog = openDialog('dialog robots', () => []);
  const body = dialog.firstElementChild!;
  const closeButton = h('div', { class: 'dialog-buttons' }, h('button', { class: 'action primary', onclick: () => dialog.close() }, t('close')));
  const title = h('h2', null, `🤖 ${t('robotsTitle')}`);
  if (!findPage(story, story.startPage)) {
    body.append(title, h('p', null, t('hint_missingStartPage')), closeButton);
    return;
  }

  const bar = h('progress', { max: 1, value: 0, 'aria-label': t('robotsPlaying') });
  body.append(title, h('p', null, t('robotsPlaying')), bar, closeButton);
  const test = new RobotTest(story);
  const started = performance.now();
  const slice = () => {
    // Closing the dialog stops the robots.
    if (!dialog.open) return;
    const now = performance.now();
    let more = true;
    while (more && performance.now() - now < SLICE_MS) more = test.playNext();
    if (more && now - started < LIMIT_MS) {
      bar.value = test.progress;
      window.setTimeout(slice);
      return;
    }
    const open = (pageId: PageId, focus?: string) => {
      dialog.close();
      parent.close();
      ctx.select(pageId, { reveal: true, focus });
    };
    body.replaceChildren(title, ...reportView(ctx, story, test.report(), open), closeButton);
  };
  slice();
}

function reportView(ctx: EditorContext, story: Story, report: RobotReport, open: (pageId: PageId, focus?: string) => void): HTMLElement[] {
  const { t } = ctx;
  const percentFormat = new Intl.NumberFormat(ctx.language, { style: 'percent', maximumFractionDigits: 0 });
  /** Never says 0 % for something that did happen, or 100 % for something that did not always. */
  const percent = (part: number, whole: number) => {
    const share = whole > 0 ? part / whole : 0;
    if (share > 0 && share < 0.01) return `< ${percentFormat.format(0.01)}`;
    if (share < 1 && share > 0.99) return `> ${percentFormat.format(0.99)}`;
    return percentFormat.format(share);
  };
  const pageName = (id: PageId) => {
    const page = findPage(story, id);
    return page ? ctx.label(page) : id;
  };
  const line = (name: string, part: number, whole: number, tone: 'good' | 'bad' | 'plain', pageId?: PageId, focus?: string) => {
    const fill = h('span', { class: `share-fill ${tone}` });
    fill.style.width = `${whole > 0 ? (part / whole) * 100 : 0}%`;
    const content = [h('span', { class: 'share-name' }, name), h('strong', null, percent(part, whole)), h('span', { class: 'share-bar' }, fill)];
    return h('li', null, pageId === undefined ? h('div', { class: 'share' }, content) : h('button', { class: 'action share', onclick: () => open(pageId, focus) }, content));
  };
  const section = (heading: string, lines: HTMLElement[], note?: string) =>
    lines.length > 0 ? [h('section', { class: 'section' }, h('h3', null, heading), note ? h('p', { class: 'field-note' }, note) : '', h('ul', { class: 'list' }, lines))] : [];
  const link = (text: string, run: () => void) => h('li', null, h('button', { class: 'action', onclick: run }, text));

  const { games } = report;
  const lost = report.lost.reduce((sum, entry) => sum + entry.count, 0);
  const outcomes = [
    ...report.endings.map((entry) =>
      line(`${ENDING_ICON[entry.ending]} ${pageName(entry.pageId)}`, entry.count, games, entry.ending === 'victory' ? 'good' : entry.ending === 'defeat' ? 'bad' : 'plain', entry.pageId),
    ),
    ...(report.deaths > 0 ? [line(`☠️ ${t('robotsDied')}`, report.deaths, games, 'bad')] : []),
    ...report.stuck.map((entry) => line(`🚧 ${t('robotsStuck', { page: pageName(entry.pageId) })}`, entry.count, games, 'bad', entry.pageId)),
    ...(lost > 0 ? [line(`🔁 ${t('robotsLost', { page: pageName(report.lost[0]!.pageId) })}`, lost, games, 'bad', report.lost[0]!.pageId)] : []),
  ];
  const compareProfessions = report.professions.length > 1 && report.endings.some((entry) => entry.ending === 'victory');
  const professionName = (id: string) => story.professions.find((p) => p.id === id)?.name || t('unnamed');
  const choiceName = (pageId: PageId, actionId: string) => findPage(story, pageId)?.actions.find((action) => action.id === actionId)?.label || '?';
  const nothingMissed = report.unseenPages.length === 0 && report.unpickedChoices.length === 0;

  return [
    h('p', { class: 'field-note' }, t('robotsIntro', { n: games })),
    ...section(t('robotsEnds'), outcomes),
    ...section(
      t('robotsProfessions'),
      compareProfessions ? report.professions.filter((p) => p.games > 0).map((p) => line(`🧙 ${professionName(p.id)}`, p.victories, p.games, 'good')) : [],
    ),
    ...section(
      t('robotsFights'),
      report.fights.map((fight) => {
        const enemy = findPage(story, fight.pageId)?.combat?.enemy.name;
        const name = pageName(fight.pageId);
        // "The Goblin King (Goblin King)" says nothing twice.
        const who = enemy && !name.toLowerCase().includes(enemy.toLowerCase()) ? ` (${enemy})` : '';
        return line(`⚔️ ${name}${who}`, fight.won, fight.fought, 'good', fight.pageId, 'enemy-name');
      }),
    ),
    ...section(
      t('robotsDeadly'),
      report.deathPages.slice(0, DEADLY_SHOWN).map((entry) => line(`☠️ ${pageName(entry.pageId)}`, entry.count, report.deaths, 'bad', entry.pageId)),
    ),
    ...section(
      t('robotsUnseen'),
      report.unseenPages.map((id) => link(`❓ ${pageName(id)}`, () => open(id))),
      t('robotsUnseenNote'),
    ),
    ...section(
      t('robotsUnpicked'),
      report.unpickedChoices.map(({ pageId, actionId }) => link(`❓ ${pageName(pageId)}: ${choiceName(pageId, actionId)}`, () => open(pageId, `action-label:${actionId}`))),
      t('robotsUnpickedNote'),
    ),
    ...(nothingMissed ? [h('p', { class: 'section' }, `✅ ${t('robotsAllSeen')}`)] : []),
  ];
}
