#!/usr/bin/env python3
"""Synthesises Sophia's notification chime (original, no samples).

Three warm notes, D5 - A5 - D6, like a soft glass/celesta bell: a pure sine
fundamental plus quiet octave and twelfth partials that fade faster.
Soft raised-cosine attack, long exponential decay, tail faded to silence.
Peak normalised to -3 dBFS. 16-bit mono 44.1 kHz PCM.

Run: python3 scripts/synth-chime.py  -> assets/sounds/sophia_chime.wav
"""
import math
import os
import struct
import wave

import numpy as np

RATE = 44100
LENGTH = 1.10  # seconds, under the 1.2 s limit
TARGET_PEAK = 10 ** (-3 / 20)  # -3 dBFS


def midi(n: float) -> float:
    return 440.0 * 2 ** ((n - 69) / 12)


def bell(buf: np.ndarray, start: float, freq: float, gain: float, decay: float, attack: float) -> None:
    s0 = int(round(start * RATE))
    n = len(buf) - s0
    t = np.arange(n) / RATE
    env = np.exp(-decay * t)
    a = np.clip(t / attack, 0.0, 1.0)
    env *= 0.5 - 0.5 * np.cos(np.pi * a)  # soft raised-cosine attack
    tone = (
        np.sin(2 * np.pi * freq * t)
        + 0.22 * np.exp(-2.2 * t) * np.sin(2 * np.pi * freq * 2 * t)
        + 0.05 * np.exp(-4.5 * t) * np.sin(2 * np.pi * freq * 3 * t)
    )
    buf[s0:] += gain * env * tone


def main() -> None:
    buf = np.zeros(int(round(LENGTH * RATE)))
    bell(buf, 0.00, midi(74), 0.80, 3.6, 0.018)  # D5
    bell(buf, 0.15, midi(81), 0.85, 3.4, 0.018)  # A5
    bell(buf, 0.30, midi(86), 1.00, 3.0, 0.020)  # D6
    # Gentle one-pole low-pass to round off the top and keep it warm.
    alpha = 1 - math.exp(-2 * math.pi * 6500 / RATE)
    y = 0.0
    for i in range(len(buf)):
        y += alpha * (buf[i] - y)
        buf[i] = y
    # Fade the last 80 ms to silence so the tail never clicks.
    fade = int(0.08 * RATE)
    buf[-fade:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade))
    buf[: int(0.002 * RATE)] *= np.linspace(0, 1, int(0.002 * RATE))
    buf *= TARGET_PEAK / np.max(np.abs(buf))
    pcm = np.round(buf * 32767).astype(np.int16)
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "sounds", "sophia_chime.wav")
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())
    peak = int(np.max(np.abs(pcm.astype(np.int32))))
    rms = float(np.sqrt(np.mean(buf ** 2)))
    print(f"wrote {os.path.normpath(out)}: {len(buf) / RATE:.3f}s, peak {peak} ({20 * math.log10(peak / 32767):.2f} dBFS), rms {20 * math.log10(rms):.2f} dBFS, clipped samples {int(np.sum(np.abs(pcm.astype(np.int32)) >= 32767))}")


if __name__ == "__main__":
    main()
