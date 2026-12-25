/**
 * When to remind the author to save a backup file. Browser storage can be cleared by the
 * user, the browser or a school's rules, and then the adventure is gone.
 *
 * Work is counted, not days: one unit for each older version the editor stores, which
 * happens at most every five minutes and only when something changed. So an adventure
 * that nobody touches never asks for anything.
 */

export interface BackupState {
  /** When the last backup file was saved. Missing: never. */
  at?: number;
  /** Units of work since the last backup. */
  work: number;
  /** The reminder appears once there is this much work; "later" moves it further away. */
  remindAt: number;
}

/** About half an hour of changes, or as many short visits. */
export const WORK_BEFORE_REMINDER = 6;

/** `work` is what a project from before the reminder existed already has behind it. */
export const newBackupState = (work = 0): BackupState => ({ work, remindAt: WORK_BEFORE_REMINDER });

export const afterWork = (state: BackupState): BackupState => ({ ...state, work: state.work + 1 });

export const afterBackup = (now: number): BackupState => ({ ...newBackupState(), at: now });

export const remindLater = (state: BackupState): BackupState => ({ ...state, remindAt: state.work + WORK_BEFORE_REMINDER });

export const shouldRemind = (state: BackupState): boolean => state.work >= state.remindAt;

/** For the project list, where "later" does not matter: a lot of work exists only in this browser. */
export const isOverdue = (state: BackupState | undefined): boolean => !!state && state.work >= WORK_BEFORE_REMINDER;
