import type { Audio, Recording } from "@gamerr/kit/audio";
import { type Beats, beatAt, loadBeats } from "./beats.ts";

/** What the lobby moves to while nothing is heard, in beats per minute. */
const QUIET_TEMPO = 84;
/** Beats in which everything repeats. The counting never jumps further than half of this. */
const BAR = 2;

/** Says in every picture which beat it is. It follows the music that is heard, and goes on by itself without any. */
export class Rhythm {
  /** Beats so far, with the part of the next one. Even beats are the strong ones. It never goes back. */
  beat = 0;
  seconds: number | null = null;
  /** How lively everything is, 0 to 1. */
  energy = 0;
  private readonly known = new Map<string, Beats | null>();
  private readonly audio: Audio;
  /** The Android TV app is still playing, and nobody knows how far it is. Better no beat than a wrong one. */
  private readonly unknown: () => boolean;

  constructor(audio: Audio, unknown: () => boolean) {
    this.audio = audio;
    this.unknown = unknown;
  }

  /** 1 on the beat, and soon 0. */
  get hit(): number {
    return Math.exp(-5 * (this.beat % 1));
  }

  /** How far the nearest beat is, in beats. */
  get off(): number {
    return Math.abs(this.beat - Math.round(this.beat));
  }

  /** Work that can start before the music does. */
  async prepare({ url }: Recording): Promise<void> {
    if (this.known.has(url)) return;
    this.known.set(url, null);
    this.known.set(url, await loadBeats(url).catch(() => null));
  }

  update(dt: number): void {
    const { target, tempo, energy } = this.listen();
    this.energy += (energy - this.energy) * (1 - Math.exp(-dt * 3));
    let next = this.beat + (dt * tempo) / 60;
    if (target !== null) {
      const off = target - next;
      const missing = off - BAR * Math.round(off / BAR);
      // The clock of the music moves in small jumps, so it only pulls.
      next += missing * (1 - Math.exp(-dt * 5));
    }
    this.beat = Math.max(this.beat, next);
  }

  private listen(): { target: number | null; tempo: number; energy: number } {
    if (this.seconds !== null) return { target: this.seconds / 0.6, tempo: 100, energy: 0.76 };
    const { place } = this.audio;
    if (!place) return { target: null, tempo: QUIET_TEMPO, energy: this.unknown() ? 0 : 0.45 };
    const { music, seconds } = place;
    // Four steps make a beat.
    if ("tracks" in music) return { target: (seconds * music.tempo) / 240, tempo: music.tempo / 4, energy: 0.5 };
    const beats = this.known.get(music.url);
    if (!beats) return { target: null, tempo: QUIET_TEMPO, energy: 0 };
    const { times, loud } = beats;
    const target = beatAt(times, seconds);
    const at = Math.min(Math.max(Math.floor(target), 0), times.length - 2);
    const gap = (times[at + 1] as number) - (times[at] as number);
    return { target, tempo: 60 / gap, energy: 0.35 + 0.65 * (loud[at] as number) };
  }
}
