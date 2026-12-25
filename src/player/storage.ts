import type { GameState } from '../shared/engine/state.ts';
import type { PageId } from '../shared/format/types.ts';

/**
 * Saved games live in the browser's localStorage, one per story, and next to them the
 * endings the player has seen, which stay when a new game begins. All access is guarded:
 * private browsing or a full storage must never break the game, only the "continue later".
 */
const key = (storyId: string) => `adventures.save.${storyId}`;
const endingsKey = (storyId: string) => `adventures.endings.${storyId}`;

export function readEndings(storyId: string): PageId[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(endingsKey(storyId)) ?? '[]');
    return Array.isArray(list) ? list.filter((id): id is PageId => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Remembers an ending. Returns whether the player sees it for the first time. */
export function addEnding(storyId: string, pageId: PageId): boolean {
  const seen = readEndings(storyId);
  if (seen.includes(pageId)) return false;
  try {
    localStorage.setItem(endingsKey(storyId), JSON.stringify([...seen, pageId]));
    return true;
  } catch {
    // Not remembered, so do not call it new: it would be "new" every time.
    return false;
  }
}

export function readSave(storyId: string): GameState | undefined {
  try {
    const text = localStorage.getItem(key(storyId));
    return text ? (JSON.parse(text) as GameState) : undefined;
  } catch {
    return undefined;
  }
}

export function writeSave(state: GameState): void {
  // When the storage is full, the place in the story matters more than the pages behind.
  for (const save of [state, { ...state, journey: undefined }]) {
    try {
      localStorage.setItem(key(state.storyId), JSON.stringify(save));
      return;
    } catch {
      // Storage unavailable or full: keep playing without saving.
    }
  }
}

export function clearSave(storyId: string): void {
  try {
    localStorage.removeItem(key(storyId));
  } catch {
    // Nothing to clear.
  }
}
