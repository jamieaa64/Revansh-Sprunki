import { Group, Texture } from "three";
import { expect, it } from "vitest";
import { Critic } from "./critics.ts";

it("faces the easel, reacts to a correct guess and turns back", () => {
  const critic = new Critic(0, 960, new Texture());
  const model = new Group();
  critic.wear(model, false);
  const pivot = model.parent!;
  expect(pivot.rotation.y).toBe(Math.PI);
  critic.cheer();
  critic.update("done", 0, 1 / 3);
  expect(Math.cos(pivot.rotation.y)).toBeCloseTo(1);
  critic.update("watching", 0, 1 / 3);
  expect(Math.cos(pivot.rotation.y)).toBeCloseTo(-1);
});

it("keeps reduced-motion visitors facing the artwork", () => {
  const critic = new Critic(1, 1100, new Texture());
  const model = new Group();
  critic.wear(model, true);
  critic.cheer();
  critic.no();
  critic.update("drawing", 1, 1 / 3);
  expect(model.parent!.rotation.y).toBe(Math.PI);
});
