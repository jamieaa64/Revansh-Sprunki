import type { Audio, Place } from "@gamerr/kit/audio";
import { expect, it } from "vitest";
import { lobbyMix } from "./lobby.ts";
import { Rhythm } from "./rhythm.ts";

const SONG = { tempo: 400, tracks: [] };
const hear = (place: Place | null) => ({ place }) as Audio;

it("follows the music within a second, wherever it starts, and never goes back", () => {
  const audio = hear(null) as { place: Place | null };
  const rhythm = new Rhythm(audio as Audio, () => false);
  for (let i = 0; i < 100; i++) rhythm.update(1 / 60);
  let before = rhythm.beat;
  for (let i = 0; i < 180; i++) {
    const seconds = 41.7 + i / 60;
    audio.place = { music: SONG, seconds };
    rhythm.update(1 / 60);
    expect(rhythm.beat).toBeGreaterThanOrEqual(before);
    before = rhythm.beat;
    if (i < 90) continue;
    const off = (rhythm.beat - (seconds * 100) / 60) % 2;
    expect(Math.min(Math.abs(off), 2 - Math.abs(off))).toBeLessThan(0.03);
  }
});

it("keeps still while the app plays music at an unknown place", () => {
  const rhythm = new Rhythm(hear(null), () => true);
  for (let i = 0; i < 100; i++) rhythm.update(1 / 60);
  expect(rhythm.energy).toBeLessThan(0.01);
});

it("opens with Vanilla and makes room for the selected parts without duplicating voices", () => {
  expect(lobbyMix([])).toEqual(["oren", "raddy", "gray", "sky"]);
  expect(lobbyMix(["oren", "original", "oren"])).toEqual(lobbyMix([]));
  expect(lobbyMix(["jevin", "pinki", "jevin", "little-rex"])).toEqual([
    "oren",
    "raddy",
    "gray",
    "jevin",
    "pinki",
    "little-rex",
  ]);
});
