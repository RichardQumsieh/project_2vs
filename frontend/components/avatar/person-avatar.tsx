"use client";

import { useState } from "react";
import { personInitials, type AvatarPerson } from "@/lib/avatar/config";

export function PersonAvatar({
  person,
  title,
  size = 36,
}: {
  person?: AvatarPerson | null;
  title?: string;
  size?: number;
}) {
  const label = title || personInitials(person);
  const [photoFailed, setPhotoFailed] = useState(false);
  return (
    <span
      className="inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-cyan-300/15 text-[0.7em] font-semibold text-cyan-50"
      style={{ width: size, height: size, fontSize: Math.max(11, size * 0.36) }}
      aria-hidden="true"
    >
      {person?.avatarUrl && !photoFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={person.avatarUrl} alt="" className="size-full object-cover" onError={() => setPhotoFailed(true)} />
      ) : (
        label.slice(0, 2)
      )}
    </span>
  );
}
