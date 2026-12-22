/** Stop leftover synth/neural engines so the unified player is the only source. */

import { stopMusic } from "../ambient-audio";
import { stopNeuralPlayback } from "../neural-audio-player";

export { stopMusic };

export function stopNeuralSafe() {
  try { stopNeuralPlayback(); } catch { /* engine may already be idle */ }
  try { stopMusic(); } catch { /* synth may already be idle */ }
}
