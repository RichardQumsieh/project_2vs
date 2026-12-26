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
  const [shown, setShown] = useState(() => ({ ms: estimatedPositionMs(playerClockSample()), durationMs: playerClockSample().durationMs }));
  useEffect(() => onPlayerClock((next) => {
    // Read the smoothed, monotonic beat clock instead of the raw tick.
    const ms = next.started !== false ? estimatedPositionMs(next) : fallbackPositionMs;
    setShown((prev) => (Math.floor(prev.ms / 1000) === Math.floor(ms / 1000) && prev.durationMs === next.durationMs ? prev : { ms, durationMs: next.durationMs }));
  }), [fallbackPositionMs]);
  const position = shown.durationMs > 0 || playerClockSample().started !== false ? shown.ms : fallbackPositionMs;
  const duration = shown.durationMs || fallbackDurationMs;
  return <Text style={{ color, textAlign: "center" }}>{formatTimecode(position)} / {formatTimecode(duration)}</Text>;
});
