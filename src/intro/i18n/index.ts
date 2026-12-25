import { makeTranslator } from '../../shared/i18n.ts';
import { cs } from './cs.ts';
import { en, type Messages } from './en.ts';

export type Translate = (key: keyof Messages) => string;

export function translator(language: string): Translate {
  return makeTranslator({ en, cs } as Record<string, Messages>, en, language);
}
