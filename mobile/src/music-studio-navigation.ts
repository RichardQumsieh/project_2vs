export type MusicStudioFlow = "none" | "create" | "generations" | "library" | "search" | "now" | "queue";

export type MusicStudioBack =
  | { flow: MusicStudioFlow; returnToQueue: boolean; closeStudio: false }
  | { closeStudio: true };

/** Where the queue returns when the user goes back, edits having been saved by the player. */
export function queueReturnFlow(origin: MusicStudioFlow): MusicStudioFlow {
  return origin === "queue" ? "now" : origin;
}

/** One step back inside the Music Studio, shared by the header arrows and Android Back. */
export function musicStudioBack(flow: MusicStudioFlow, returnToQueue: boolean, queueOrigin: MusicStudioFlow): MusicStudioBack {
  if ((flow === "library" || flow === "search" || flow === "generations") && returnToQueue) {
    return { flow: "queue", returnToQueue: false, closeStudio: false };
  }
  if (flow === "queue") {
    return { flow: queueReturnFlow(queueOrigin), returnToQueue, closeStudio: false };
  }
  if (flow !== "none") return { flow: "none", returnToQueue, closeStudio: false };
  return { closeStudio: true };
}

/** Forward moves toward the end of the reading direction; Back reverses it. */
export function musicSheetOffset(direction: "forward" | "backward", rtl: boolean): number {
  const forward = direction === "forward" ? 1 : -1;
  return 24 * forward * (rtl ? -1 : 1);
}
