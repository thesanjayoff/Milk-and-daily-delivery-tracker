import type { LocaleCode } from '../types/domain';
import { en, type TranslationDict } from './en';
import { ta } from './ta';

export function getTranslations(locale: LocaleCode): TranslationDict {
  return locale === 'ta' ? ta : en;
}

export { en, ta };
