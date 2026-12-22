import React, { useEffect, useState } from "react";
import { Text } from "react-native";
import { estimatedPositionMs, onPlayerClock, playerClockSample } from "./player/player-clock";
import { formatTimecode } from "./neural-audio-model";

/** Time label that follows the playback clock without re-rendering its parent. */
export const PlayerClockLabel = React.memo(function PlayerClockLabel({
  fallbackPositionMs,
  fallbackDurationMs,
  color,
}: {
  fallbackPositionMs: number;
  fallbackDurationMs: number;
  color: string;
}) {
  const [sample, setSample] = useState(() => playerClockSample());
  useEffect(() => onPlayerClock((next) => {
    setSample((prev) => {
      if (Math.floor(estimatedPositionMs(prev) / 1000) === Math.floor(next.positionMs / 1000) && prev.durationMs === next.durationMs && prev.seekSeq === next.seekSeq) return prev;
      return next;
    });
  }), []);
  const position = sample.at > 0 ? sample.positionMs : fallbackPositionMs;
  const duration = sample.durationMs || fallbackDurationMs;
  return <Text style={{ color, textAlign: "center" }}>{formatTimecode(position)} / {formatTimecode(duration)}</Text>;
});
