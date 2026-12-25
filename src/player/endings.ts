import type { PageId, Story } from '../shared/format/types.ts';
import { validateStory } from '../shared/format/validate.ts';

/** How many of the story's endings the player has seen, for "2 of 5 endings". */
export interface EndingsFound {
  found: number;
  total: number;
}

/**
 * Compares the endings seen so far with the story as it is now. An ending nobody can get to
 * is not counted, or a player could never find them all. Undefined when there is nothing to
 * collect: stories with one ending or none.
 */
export function endingsFound(story: Story, seen: PageId[]): EndingsFound | undefined {
  const unreachable = new Set(validateStory(story).flatMap((problem) => (problem.code === 'unreachablePage' ? [problem.pageId] : [])));
  // Seen ones always count: the author may have changed the story since.
  const endings = story.pages.filter((page) => page.ending && (!unreachable.has(page.id) || seen.includes(page.id)));
  if (endings.length < 2) return undefined;
  return { found: endings.filter((page) => seen.includes(page.id)).length, total: endings.length };
}
