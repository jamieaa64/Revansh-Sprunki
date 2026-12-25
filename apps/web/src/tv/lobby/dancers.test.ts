import { MAX_SEATS } from "@gamerr/kit";
import { Group, type Mesh } from "three";
import { expect, it, vi } from "vitest";
import { Dancers, type Motion, seatX } from "./dancers.ts";
import { OriginalPack } from "./packs/original.ts";

const pulse = { beat: 0, hit: 1, energy: 0.5 };

it("keeps the original shapes asleep until occupied and reuses them when a seat is freed", () => {
  const row = new Dancers(new OriginalPack());
  expect(row.group.children).toHaveLength(MAX_SEATS);
  for (const [seat, dancer] of row.all.entries()) {
    const group = dancer.group;
    const body = group.children[0]!;
    const shape = body.children[0] as Mesh;
    const sleeping = shape.geometry;
    dancer.update(0, pulse, false);
    expect(group.position.x).toBe(seatX(seat));
    expect(body.position.y).toBeCloseTo(0.78);
    expect(group.children[1]!.visible).toBe(false);
    expect(dancer.set(true, false)).toBe(true);
    const awake = shape.geometry;
    expect(awake).not.toBe(sleeping);
    expect(group.children[1]!.visible).toBe(true);
    expect(dancer.set(true, true)).toBe(false);
    expect(dancer.awake).toBe(false);
    expect(dancer.set(true, false)).toBe(false);
    expect(dancer.awake).toBe(true);
    dancer.set(false, false);
    expect(shape.geometry).toBe(sleeping);
    dancer.set(true, false);
    expect(shape.geometry).toBe(awake);
  }
  row.dispose();
});

it("gives another pack the same joins, hops, reduced motion and cleanup without requiring limbs", () => {
  const events: string[] = [];
  const figures = Array.from({ length: MAX_SEATS }, (_, seat) => ({
    group: new Group(),
    set: vi.fn(),
    pose: vi.fn<(motion: Motion) => void>(),
    dispose: () => events.push(String(seat)),
  }));
  const row = new Dancers({ id: "test", create: (seat) => figures[seat]!, dispose: () => events.push("pack") });
  const dancer = row.all[1]!;
  const figure = figures[1]!;
  expect(dancer.set(true, false)).toBe(true);
  expect(dancer.set(true, false)).toBe(false);
  expect(figure.set).toHaveBeenCalledTimes(1);
  expect(dancer.height).toBe(7);
  const land = () => {
    let count = 0;
    for (let i = 0; i < 60; i++) if (dancer.update(1 / 60, pulse, false)) count++;
    expect(count).toBe(1);
    expect(dancer.height).toBe(0);
  };
  land();
  dancer.hop(true);
  dancer.update(1 / 60, pulse, false);
  expect(figure.group.position.y).toBeGreaterThan(0);
  expect(figure.group.rotation.y).toBeLessThan(0);
  expect(figure.pose).toHaveBeenLastCalledWith(expect.objectContaining({ flying: true, dancing: true }));
  land();
  dancer.update(0, pulse, true);
  expect(figure.pose).toHaveBeenLastCalledWith(expect.objectContaining({ calm: true, dancing: false }));
  dancer.set(true, true);
  dancer.update(0, pulse, false);
  expect(figure.pose).toHaveBeenLastCalledWith(expect.objectContaining({ here: true, dancing: false }));
  expect(figures[0]!.set).not.toHaveBeenCalled();
  row.dispose();
  expect(events).toEqual([...figures.map((_, seat) => String(seat)), "pack"]);
});
