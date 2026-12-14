import type { ProfileView } from "./profile-api";

/**
 * Your own profile, shared by the You tab, the profile screen and the app shell,
 * so a new photo or status shows everywhere the moment it is saved.
 */
let current: ProfileView | null = null;
const listeners = new Set<(profile: ProfileView) => void>();

export function getMyProfile() {
  return current;
}

export function publishMyProfile(profile: ProfileView) {
  current = current && current.id === profile.id ? { ...current, ...profile } : profile;
  const next = current;
  listeners.forEach((listener) => listener(next));
}

export function subscribeMyProfile(listener: (profile: ProfileView) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetMyProfile() {
  current = null;
}
