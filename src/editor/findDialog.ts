import { h, openDialog } from '../shared/dom.ts';
import type { EditorContext } from './context.ts';
import { findText, findUses, type Hit, type Thing } from './find.ts';
import { findPage } from './ops.ts';
import { textInput } from './panel.ts';

/** The "Find" dialog, and "Where is it used?" for items and counters. */

/** More than this nobody reads through; typing another letter is faster. */
const SHOWN = 100;

/** What was searched last, so that going through the results one by one does not need typing. */
let last = { projectId: '', query: '' };

/** The name of what a hit is in: a page, or an entry of one of the lists. */
function hitName(ctx: EditorContext, hit: Hit): string {
  const { t, story } = ctx;
  const page = findPage(story, hit.pageId);
  if (page) return ctx.label(page);
  if (hit.itemId) return `🎒 ${story.items.find((i) => i.id === hit.itemId)?.name || t('unnamed')}`;
  if (hit.counterId) return `🔢 ${story.counters.find((c) => c.id === hit.counterId)?.name || t('unnamed')}`;
  if (hit.professionId) return `🧙 ${story.professions.find((p) => p.id === hit.professionId)?.name || t('unnamed')}`;
  return `🧙 ${t('heroTitle')}`;
}

/** Hits as buttons that open the place. `leave` closes the dialogs that would cover it. */
function hitList(ctx: EditorContext, hits: Hit[], leave: () => void): HTMLElement {
  const { t } = ctx;
  return h(
    'ul',
    { class: 'list' },
    hits.slice(0, SHOWN).map((hit) => {
      const place = t(`place_${hit.place}`) + (hit.choice ? ` ${t('quoted', { text: hit.choice })}` : '');
      const uses = (hit.uses ?? []).map((use) => t(`use_${use}`)).join(', ');
      return h(
        'li',
        null,
        h(
          'button',
          {
            class: 'action hit',
            onclick: () => {
              leave();
              ctx.openHit(hit);
            },
          },
          h('strong', null, hitName(ctx, hit)),
          h('small', null, uses ? `${place}: ${uses}` : place),
          hit.snippet && h('span', { class: 'hit-text' }, hit.snippet.before, h('mark', null, hit.snippet.match), hit.snippet.after),
        ),
      );
    }),
  );
}

export function openFind(ctx: EditorContext): void {
  const { t } = ctx;
  if (last.projectId !== ctx.projectId) last = { projectId: ctx.projectId, query: '' };
  const dialog = openDialog('dialog find', () => []);
  const count = h('p', { class: 'field-note', role: 'status' });
  const results = h('div');
  let hits: Hit[] = [];
  const search = (query: string) => {
    last.query = query;
    hits = findText(ctx.story, query);
    count.textContent = query.trim() === '' ? t('findHelp') : hits.length === 0 ? t('findNone') : t('findCount', { n: hits.length });
    results.replaceChildren(hitList(ctx, hits, () => dialog.close()));
  };
  const input = textInput(last.query, { placeholder: t('findPlaceholder'), 'aria-label': t('find') }, search);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') results.querySelector('button')?.click();
  });
  dialog.firstElementChild!.append(
    h('h2', null, `🔍 ${t('find')}`),
    input,
    count,
    results,
    h('div', { class: 'dialog-buttons' }, h('button', { class: 'action', onclick: () => dialog.close() }, t('close'))),
  );
  search(last.query);
  input.focus();
  input.select();
}

/** `parent` is the dialog the question was asked in; it closes when a result is opened. */
export function openUses(ctx: EditorContext, thing: Thing, parent: HTMLDialogElement): void {
  const { t, story } = ctx;
  const name = (thing.kind === 'item' ? story.items : story.counters).find((entry) => entry.id === thing.id)?.name || t('unnamed');
  const hits = findUses(story, thing);
  openDialog('dialog find', (dialog) => [
    h('h2', null, `🔍 ${t('usesTitle', { name })}`),
    hits.length === 0 ? h('p', null, t('usesNone')) : h('p', { class: 'field-note' }, t('findCount', { n: hits.length })),
    hitList(ctx, hits, () => {
      dialog.close();
      parent.close();
    }),
    h('div', { class: 'dialog-buttons' }, h('button', { class: 'action primary', onclick: () => dialog.close() }, t('close'))),
  ]);
}
