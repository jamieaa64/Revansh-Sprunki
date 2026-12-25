import { mountAvatar, type Poster } from "@gamerr/kit/stage";
import { buildBoat, pilot } from "./view/boats.ts";

/** Two lantern boats, side by side. */
export const avatarCount = 2;
export const poster: Poster = (avatars = []) =>
  [0, 5].map((seat, i) => {
    const model = buildBoat(seat);
    const { group } = model;
    mountAvatar(model.hull, avatars[i], pilot());
    group.position.set(i === 0 ? 0.6 : -0.8, 0, i === 0 ? 1.1 : -1.2);
    group.rotation.y = -0.7;
    return group;
  });
