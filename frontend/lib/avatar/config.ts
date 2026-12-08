export type AvatarPerson = {
  displayName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
};

export function personInitials(person: AvatarPerson | null | undefined, fallback = "?"): string {
  const name = person?.displayName?.trim() || person?.username?.trim() || fallback;
  const parts = name.split(/\s+/).slice(0, 2);
  const letters = parts.map((part) => part.charAt(0).toLocaleUpperCase()).join("");
  return letters || fallback;
}
