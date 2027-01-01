/**
 * Whether the screen this component is on is the one on view: `useIsFocused()` from the route tree,
 * true outside it (a component rendered on its own, in a test or a portal). On web, visited tab
 * screens stay mounted and laid out under the active one, so a canvas there still counts as "in
 * the viewport": this is what tells it to stop painting.
 */
import { useIsFocused } from 'expo-router';

export function useScreenFocused(): boolean {
  try {
    // useIsFocused reads one context and throws only when there is none: the hook order is the same either way.
    return useIsFocused();
  } catch {
    return true;
  }
}
