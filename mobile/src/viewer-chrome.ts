import { StatusBar } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { viewerChrome } from "./viewer-layout";

export type ViewerChrome = ReturnType<typeof viewerChrome>;

/**
 * Padding for full-screen viewers/editors so the close button and controls never sit under the
 * status bar, notch or gesture bar. Use with Modal statusBarTranslucent (Android edge-to-edge).
 */
export function useViewerChrome(): ViewerChrome {
  const insets = useSafeAreaInsets();
  return viewerChrome(insets, StatusBar.currentHeight ?? 0);
}
