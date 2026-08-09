import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildAppFonts } from '@/services/calculations/appFonts';

/**
 * Resolved native font families for the current profile / session override.
 */
export function useNaviFonts() {
  const { tokens } = useNaviTheme();
  return tokens?.fonts || buildAppFonts(tokens?.fontFamily || 'system');
}
