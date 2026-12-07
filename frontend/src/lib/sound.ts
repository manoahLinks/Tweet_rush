import { useSyncExternalStore } from "react";
import type { Mark } from "./word";

// Game sounds, synthesized with the Web Audio API: no files to load, nothing to cache.
// Browsers only allow audio after a user gesture, so the context is created on the first key or tap.

const STORAGE_KEY = "tweetrush.sound";
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = localStorage.getItem(STORAGE_KEY) !== "off";
const listeners = new Set<() => void>();

function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (!enabled) return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return { ctx, out: master! };
}

// Unlock on the first gesture so sounds that play later (after a transaction) are allowed.
for (const ev of ["pointerdown", "keydown"] as const) {
  window.addEventListener(ev, () => audio(), { once: true, capture: true });
}

interface Note {
  freq: number;
  at?: number; // seconds from now
  dur?: number;
  type?: OscillatorType;
  gain?: number;
  slide?: number; // target frequency at the end
  detune?: number;
}

function play(notes: Note[]) {
  const a = audio();
  if (!a) return;
  const now = a.ctx.currentTime + 0.01;
  for (const n of notes) {
    const start = now + (n.at ?? 0);
    const dur = n.dur ?? 0.12;
    const osc = a.ctx.createOscillator();
    const env = a.ctx.createGain();
    osc.type = n.type ?? "sine";
    osc.frequency.setValueAtTime(n.freq, start);
    if (n.slide) osc.frequency.exponentialRampToValueAtTime(n.slide, start + dur);
    if (n.detune) osc.detune.value = n.detune;
    const peak = n.gain ?? 0.2;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(peak, start + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(env).connect(a.out);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }
}

export const sound = {
  /** A key press: barely there. */
  key() {
    play([{ freq: 1500, dur: 0.03, type: "triangle", gain: 0.05 }]);
  },

  /** One tile turning over: pitch says the colour. */
  tile(mark: Mark, index: number) {
    if (mark === "green") play([{ freq: 784 + index * 40, dur: 0.16, type: "triangle", gain: 0.22 }]);
    else if (mark === "yellow") play([{ freq: 587 + index * 30, dur: 0.14, type: "triangle", gain: 0.18 }]);
    else play([{ freq: 180, dur: 0.07, type: "sine", gain: 0.12, slide: 140 }]);
  },

  /** A point landing on the score counter; `step` raises the pitch as the count climbs. */
  tick(step = 0) {
    play([{ freq: 1100 + Math.min(step, 40) * 22, dur: 0.035, type: "square", gain: 0.045 }]);
  },

  /** The total settling: a two-note coin. */
  coin() {
    play([
      { freq: 988, dur: 0.08, type: "square", gain: 0.09 },
      { freq: 1319, at: 0.07, dur: 0.28, type: "square", gain: 0.09 },
    ]);
  },

  /** Solved: a game-show buzzer stab followed by a rising fanfare. */
  win() {
    const buzz = (at: number) =>
      [523.25, 659.25, 783.99].flatMap((f) => [
        { freq: f, at, dur: 0.16, type: "sawtooth" as const, gain: 0.07 },
        { freq: f, at, dur: 0.16, type: "square" as const, gain: 0.05, detune: 9 },
      ]);
    play([
      ...buzz(0),
      ...buzz(0.19),
      ...[523.25, 659.25, 783.99, 1046.5].map((f, i) => ({ freq: f, at: 0.42 + i * 0.085, dur: 0.14, type: "triangle" as const, gain: 0.2 })),
      { freq: 1046.5, at: 0.8, dur: 0.7, type: "triangle", gain: 0.18 },
      { freq: 1318.5, at: 0.8, dur: 0.7, type: "triangle", gain: 0.12 },
      { freq: 1568, at: 0.8, dur: 0.7, type: "sine", gain: 0.1 },
    ]);
  },

  /** Out of guesses: a low, short two-step down. */
  lose() {
    play([
      { freq: 311, dur: 0.22, type: "sawtooth", gain: 0.06, slide: 294 },
      { freq: 233, at: 0.24, dur: 0.5, type: "sawtooth", gain: 0.06, slide: 196 },
    ]);
  },

  /** A guess that didn't go through. */
  error() {
    play([{ freq: 160, dur: 0.18, type: "square", gain: 0.06, slide: 120 }]);
  },
};

export function setSoundEnabled(on: boolean) {
  enabled = on;
  localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  listeners.forEach((l) => l());
}

export function useSoundEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => enabled,
  );
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
