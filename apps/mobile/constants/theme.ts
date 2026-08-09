/**
 * Expo scaffolding, re-pointed at the real palette.
 *
 * This file shipped with create-expo-app and declared its own teal-and-grey
 * light/dark colours — a THIRD palette, alongside `constants/naviPalette.js`
 * and the mini-games one, none of which agreed. No Navi screen imports it
 * directly, but `hooks/use-theme-color.ts` and `components/ui/collapsible.tsx`
 * still do, which is exactly how a retired palette comes back to life.
 *
 * Rather than delete it and break those, the values now derive from
 * `naviPalette` — the one whose every pair is asserted by
 * services/__manual__/naviPalette.check.js. Anything still reading `Colors`
 * gets the checked colours instead of the scaffolding's.
 *
 * New code should use `useNaviTheme()` from `lib/NaviAdaptationProvider`, which
 * also carries text size, touch targets and reduced motion.
 */

import { Platform } from 'react-native';

import { DARK, LIGHT } from '@/constants/naviPalette';

export const Colors = {
  light: {
    text: LIGHT.textPrimary,
    background: LIGHT.background,
    tint: LIGHT.primary,
    icon: LIGHT.textSecondary,
    tabIconDefault: LIGHT.textMuted,
    tabIconSelected: LIGHT.primary,
  },
  dark: {
    text: DARK.textPrimary,
    background: DARK.background,
    tint: DARK.primary,
    icon: DARK.textSecondary,
    tabIconDefault: DARK.textMuted,
    tabIconSelected: DARK.primary,
  },
};

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
    serif: "Georgia, 'Times New Roman', serif",
    rounded: "'SF Pro Rounded', 'Hiragino Maru Gothic ProN', Meiryo, 'MS PGothic', sans-serif",
    mono: "SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
  },
});
