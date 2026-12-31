import { useEffect, useRef } from "react";
import { Keyboard, TextInput } from "react-native";

export interface KeyboardDismissDriver {
  dismiss: () => void;
  blurFocusedInput?: () => void;
}

const defaultDriver: KeyboardDismissDriver = {
  dismiss: () => {
    try {
      Keyboard.dismiss();
    } catch {
      // Safe no-op in non-native environments.
    }
  },
  blurFocusedInput: () => {
    try {
      const state = (TextInput as unknown as {
        State?: { currentlyFocusedInput?: () => { blur?: () => void } | null };
      }).State;
      state?.currentlyFocusedInput?.()?.blur?.();
    } catch {
      // Safe no-op if TextInput.State is unavailable.
    }
  },
};

/**
 * Dismisses the soft keyboard and blurs any currently focused TextInput.
 * Safe to call from navigation transitions, modal/sheet/drawer opens, and Android back handlers.
 */
export function dismissKeyboard(driver: KeyboardDismissDriver = defaultDriver): void {
  driver.blurFocusedInput?.();
  driver.dismiss();
}

/**
 * Pure comparison helper for navigation/overlay dependency snapshots.
 */
export function hasTransitioned(prev: readonly unknown[], next: readonly unknown[]): boolean {
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

/**
 * Central navigation/overlay hook: dismisses the keyboard whenever any tracked
 * screen, tab, deck, chat, modal, sheet, or drawer value changes after mount.
 * Unrelated re-renders (e.g. typing or sending a message in the composer) do not dismiss it.
 */
export function useDismissKeyboardOnChange(
  deps: readonly unknown[],
  driver: KeyboardDismissDriver = defaultDriver,
): void {
  const prevRef = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = deps;
    if (prev !== null && hasTransitioned(prev, deps)) {
      dismissKeyboard(driver);
    }
  });
}
