import { useCallback } from 'react';
import { useLang } from '../../i18n/LanguageContext';
import { intakeCopy } from './copy';

/** Load the detailed intake vocabulary with the request flow, not the app shell. */
export function useIntakeLang() {
  const language = useLang();
  const { lang, t: commonText } = language;
  const t = useCallback(
    (key: string) => {
      const vocabulary: Readonly<Record<string, string>> = intakeCopy[lang];
      return vocabulary[key] ?? commonText(key);
    },
    [lang, commonText],
  );
  return { ...language, t };
}
