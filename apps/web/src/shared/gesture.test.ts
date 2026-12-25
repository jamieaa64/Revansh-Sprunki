import { Group } from "three";
import { expect, it } from "vitest";
import { Gesture } from "./gesture.ts";

function performer() {
  const model = new Group();
  model.name = "pinki";
  const head = new Group();
  head.name = "pinki-head";
  head.rotation.x = 0.06;
  model.add(head);
  return { gesture: new Gesture(model), head };
}

it("hops on selection, lands, then waves again while idle", () => {
  const { gesture, head } = performer();
  const glove = gesture.group.children[1]!;
  gesture.pose(0.3, false);
  expect(gesture.group.position.y).toBeGreaterThan(0.3);
  expect(glove.visible).toBe(true);
  expect(head.rotation.x).not.toBe(0.06);
  gesture.pose(1.3, false);
  expect(gesture.group.position.y).toBe(0);
  expect(glove.visible).toBe(false);
  let waves = 0;
  for (let i = 0; i < 90; i++) {
    gesture.pose(0.1, false);
    if (glove.visible) waves++;
    expect(gesture.group.position.y).toBe(0);
  }
  expect(waves).toBeGreaterThan(0);
  expect(waves).toBeLessThan(20);
  gesture.dispose();
});

it("returns to the model's rest pose under reduced motion", () => {
  const { gesture, head } = performer();
  gesture.pose(0.3, false);
  gesture.pose(0.1, true);
  expect(gesture.group.position.y).toBe(0);
  expect(gesture.group.children[1]!.visible).toBe(false);
  expect(head.rotation.toArray().slice(0, 3)).toEqual([0.06, 0, 0]);
  gesture.dispose();
});
