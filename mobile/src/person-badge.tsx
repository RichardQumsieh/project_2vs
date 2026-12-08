import { Image } from "expo-image";
import React, { useState } from "react";
import { personInitials, type AvatarPerson } from "../../frontend/lib/avatar/config";
import { Avatar } from "./ui";

export function PersonBadge({
  person,
  size,
  title,
}: {
  person?: AvatarPerson | null;
  size: number;
  title?: string;
}) {
  const label = title || personInitials(person, "S");
  const [photoFailed, setPhotoFailed] = useState(false);
  if (person?.avatarUrl && !photoFailed) {
    return (
      <Image
        accessibilityElementsHidden
        source={{ uri: person.avatarUrl }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        onError={() => setPhotoFailed(true)}
      />
    );
  }
  return <Avatar title={label} size={size} />;
}
