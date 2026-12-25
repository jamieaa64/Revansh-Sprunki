import { mountAvatar } from "@gamerr/kit/stage";
import { Group } from "three";
import { expect, it } from "vitest";
import { poster } from "../poster.ts";
import { buildHippo, pilot } from "./hippo.ts";

it("keeps the inflatable around the chosen character through charging and impacts", () => {
  const model = buildHippo(0);
  mountAvatar(model.body, null, pilot(model));
  expect(model.hide.visible).toBe(true);
  const guest = new Group();
  mountAvatar(model.body, guest, pilot(model));
  expect(model.hide.visible).toBe(false);
  expect(model.ring.visible).toBe(true);
  expect(guest.parent?.parent).toBe(model.ring.parent);
  expect(guest.parent!.position.y).toBeLessThan(model.ring.position.y);
  expect(guest.parent!.position.y + pilot(model).height).toBeGreaterThan(model.ring.position.y);
});
it("mounts all three lobby actors in separate rings", () => {
  const guests = [new Group(), new Group(), new Group()];
  const turns = poster(guests);
  for (const [i, guest] of guests.entries()) expect(turns[i]?.getObjectById(guest.id)).toBe(guest);
});
