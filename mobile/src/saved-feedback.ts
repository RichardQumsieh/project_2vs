/** Small confirmations ("Saved", "Starred") shown as a glass pill near the bottom of the screen. */
type Listener = (text: string) => void;
const listeners = new Set<Listener>();

export function showSavedFeedback(text: string) {
  listeners.forEach((listener) => listener(text));
}

export function subscribeSavedFeedback(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
