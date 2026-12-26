import { expect, it, vi } from "vitest";
import { Band, CYCLE, instrumental, PHRASE, pair } from "./band.ts";
import party from "./party.json";

function buffer(numberOfChannels: number, length: number, sampleRate: number) {
  const data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  return { numberOfChannels, length, sampleRate, getChannelData: (ch: number) => data[ch]! } as AudioBuffer;
}
const ctx = { sampleRate: 8000, createBuffer: buffer } as BaseAudioContext;

it("aligns both takes to beat 17 and wraps after beat 32", () => {
  const n = PHRASE * ctx.sampleRate;
  const a = buffer(1, n + 400, 8000);
  const b = buffer(2, n - 300, 8000);
  a.getChannelData(0).fill(1);
  b.getChannelData(0).fill(-1);
  b.getChannelData(1).fill(-0.5);
  const mix = pair(ctx, [a, b]);
  expect(mix.length).toBe(76800);
  expect(mix.getChannelData(0)[n - 1]).toBe(0);
  expect(mix.getChannelData(1)[n - 40]).toBe(1);
  expect(mix.getChannelData(0)[n]).toBe(-1);
  expect(mix.getChannelData(1)[n]).toBe(-0.5);
  expect(mix.getChannelData(1).at(-1)).toBe(0);
});
it("provides complete separate daytime and dinosaur banks", () => {
  const players = party.characters;
  expect(new Set(players.map((p) => p.id)).size).toBe(players.length);
  expect(
    players
      .filter((c) => c.slot !== undefined)
      .map((c) => c.slot)
      .sort((a, b) => a! - b!),
  ).toEqual(Array.from({ length: 19 }, (_, i) => i));
  expect(players.filter((c) => c.dino !== undefined).map((c) => c.dino)).toEqual(
    Array.from({ length: 20 }, (_, i) => i),
  );
  expect(players.filter((c) => c.visitor).map((c) => c.id)).toEqual(["e", "j", "little-rex"]);
  for (const c of players.filter((c) => c.dino === undefined)) {
    const track = instrumental(ctx, c.id).getChannelData(0);
    expect(track.length).toBe(ctx.sampleRate * CYCLE);
    expect(track.every(Number.isFinite)).toBe(true);
    expect(track.some((x) => x > 0.01)).toBe(true);
  }
});
it("shares a start time, deduplicates voices and cancels stale previews", async () => {
  const start = vi.fn(),
    stop = vi.fn();
  const context = {
    ...ctx,
    currentTime: 4,
    createGain: () => ({ connect: vi.fn(), gain: { setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() } }),
    createBufferSource: () => ({ connect: vi.fn(), start, stop }),
  };
  const band = new Band({ context } as unknown as AudioNode);
  const first = band.play(["e"]);
  band.stop();
  await first;
  expect(start).not.toHaveBeenCalled();
  await band.play(["e", "j", "j", "original"]);
  await band.play(["j", "e"]);
  expect(start.mock.calls).toEqual([
    [4.025, 0],
    [4.025, 0],
  ]);
  context.currentTime = 5.025;
  expect(band.seconds).toBeCloseTo(1);
  const remix = band.play(["j"]);
  expect(stop).not.toHaveBeenCalled();
  await remix;
  expect(start.mock.calls.at(-1)?.[1]).toBeCloseTo(1.025);
  expect(band.seconds).toBeCloseTo(1);
  await band.play(["j"], true);
  expect(start.mock.calls.at(-1)?.[1]).toBe(0);
  band.stop();
  expect(stop).toHaveBeenCalledTimes(4);
  expect(band.seconds).toBeNull();
});
