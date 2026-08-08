/**
 * NAVI — the one way a component asks for a string.
 *
 * `const t = useTranslate();` then `t('compte.title')`. The language comes from
 * `tokens.language`, which is derived from the user's preference — so changing
 * Langue in Compte re-renders every subscriber with new words, the same way
 * changing the theme re-renders them with new colours. There is no separate
 * i18n provider to keep in sync, because there is no second source of truth.
 */

import { useMemo } from 'react';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { translatorFor } from '@/constants/naviStrings';

/** @returns {(key: string) => string} */
export function useTranslate() {
  const { tokens } = useNaviTheme();
  return useMemo(() => translatorFor(tokens.language), [tokens.language]);
}

export default useTranslate;
