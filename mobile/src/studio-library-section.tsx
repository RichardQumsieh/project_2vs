import React, { useEffect, useRef } from "react";
import { View } from "react-native";

/** The former Living canvas, below Living Studio's apps. Old links scroll here once. */
export function StudioLibrarySection({ scroller, focus, onHandled, children }: {
  scroller: React.RefObject<{ scrollTo: (options: { y: number; animated: boolean }) => void } | null>;
  focus: number;
  onHandled?: () => void;
  children: React.ReactNode;
}) {
  const y = useRef(0);
  const handled = useRef(onHandled);
  handled.current = onHandled;
  useEffect(() => {
    if (!focus) return;
    const timer = setTimeout(() => {
      scroller.current?.scrollTo({ y: Math.max(0, y.current - 12), animated: true });
      handled.current?.();
    }, 350);
    return () => clearTimeout(timer);
  }, [focus, scroller]);
  return <View onLayout={(event) => { y.current = event.nativeEvent.layout.y; }}>{children}</View>;
}
