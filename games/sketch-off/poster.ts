import type { Poster } from "@gamerr/kit/stage";
import { Critic } from "./view/critics.ts";
import { Frame } from "./view/gallery.ts";
import { clay, gold } from "./view/paint.ts";

/** Two critics in front of an empty canvas, which they already dislike. */
export const avatarCount = 2;
export const poster: Poster = (avatars = []) => {
  const frame = new Frame(0, gold(), clay(), false);
  for (let i = 0; i < 40; i++) frame.update(false, 1, 0.05);
  frame.group.position.set(0, 3.4, -1.5);
  frame.group.userData.still = true;
  const critics = [0, 1].map((seat, i) => {
    const visitor = new Critic(seat, 960, clay());
    const model = avatars[seat];
    if (model) visitor.wear(model, true);
    const { group } = visitor;
    group.scale.setScalar(1.7);
    group.position.set(i === 0 ? -1.7 : 1.7, 2, 1.5);
    group.rotation.y = 0;
    return group;
  });
  return [frame.group, ...critics];
};
